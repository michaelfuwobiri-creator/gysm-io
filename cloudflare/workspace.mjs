// A private workspace per GYSM user: their files plus a simulated bash shell.
// Replaces Vercel Sandbox on Cloudflare and needs no containers, so it works on
// the Workers Free plan. Files live in this Durable Object's own SQLite storage;
// nothing here can reach another user's object, the network or the app's secrets.
import { DurableObject } from "cloudflare:workers";

const HOME = "/home/user";
const MAX_BYTES = 25 * 1024 * 1024;
const MAX_FILES = 2000;
const CHUNK = 1024 * 1024; // SQLite values are limited to 2 MB.
const MARK = "__GYSM_CWD__";

const WRAPPER = `
cd "\${GYSM_CWD:-$HOME/workspace}" 2>/dev/null || cd "$HOME/workspace"
eval "$GYSM_CMD"
__gysm_ec=$?
printf '\\n${MARK}%s\\n' "$(pwd)"
exit $__gysm_ec
`;

const same = (a, b) => a.length === b.length && Buffer.compare(a, b) === 0;

export class Workspace extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS entries (path TEXT PRIMARY KEY, type TEXT NOT NULL, mode INTEGER NOT NULL, target TEXT)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS chunks (path TEXT NOT NULL, idx INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (path, idx))");
    this.queue = Promise.resolve();
  }

  // One operation at a time, so two requests can't interleave their file changes.
  run(work) {
    const next = this.queue.then(work);
    this.queue = next.catch(() => {});
    return next;
  }

  async load() {
    if (this.fs) return;
    const { Bash, InMemoryFs, defineCommand } = await import("just-bash/browser");
    const fs = new InMemoryFs({}, { maxTotalBytes: MAX_BYTES * 2 });
    const saved = new Map();
    await fs.mkdir(`${HOME}/workspace`, { recursive: true });
    await fs.mkdir("/tmp", { recursive: true });
    for (const row of this.sql.exec("SELECT path, type, mode, target FROM entries ORDER BY path")) {
      if (row.type === "dir") await fs.mkdir(row.path, { recursive: true });
      else if (row.type === "link") await fs.symlink(row.target, row.path);
      else {
        const parts = [...this.sql.exec("SELECT data FROM chunks WHERE path = ? ORDER BY idx", row.path)].map((c) => Buffer.from(c.data));
        await fs.writeFile(row.path, new Uint8Array(Buffer.concat(parts)));
        await fs.chmod(row.path, row.mode);
      }
      saved.set(row.path, await this.entry(fs, row.path));
    }
    const realpath = defineCommand("realpath", async (args, c) => {
      const paths = args.filter((a) => !a.startsWith("-") || a === "-");
      try {
        const out = await Promise.all(paths.map((p) => c.fs.realpath(c.fs.resolvePath(c.cwd, p))));
        return { stdout: out.join("\n") + "\n", stderr: "", exitCode: 0 };
      } catch {
        return { stdout: "", stderr: `realpath: ${paths[0] ?? ""}: No such file or directory\n`, exitCode: 1 };
      }
    });
    this.bash = new Bash({
      fs,
      cwd: `${HOME}/workspace`,
      env: { HOME, USER: "user", TERM: "dumb", PAGER: "cat" },
      customCommands: [realpath],
      // The clock doesn't advance during pure computation on Workers, so counts
      // (not time) are what stop a runaway script.
      executionLimits: { maxCommandCount: 20000, maxLoopIterations: 20000 },
    });
    this.saved = saved;
    this.fs = fs;
  }

  async entry(fs, path) {
    const st = await fs.lstat(path);
    if (st.isSymbolicLink) return { type: "link", mode: 0o777, target: await fs.readlink(path) };
    if (st.isDirectory) return { type: "dir", mode: st.mode ?? 0o755 };
    return { type: "file", mode: st.mode ?? 0o644, data: Buffer.from(await fs.readFileBuffer(path)) };
  }

  // Writes only what changed. If the workspace is over its limit, nothing is
  // saved and the in-memory copy is dropped, so the last good state returns.
  async save() {
    const now = new Map();
    let bytes = 0;
    for (const path of this.fs.getAllPaths()) {
      if (!path.startsWith(`${HOME}/`)) continue;
      const e = await this.entry(this.fs, path);
      bytes += e.data?.length ?? 0;
      now.set(path, e);
    }
    if (bytes > MAX_BYTES || now.size > MAX_FILES) {
      this.fs = null;
      throw new Error(`WORKSPACE_FULL: the workspace is limited to ${MAX_BYTES / 1048576} MB and ${MAX_FILES} files. The last change was not kept.`);
    }
    this.ctx.storage.transactionSync(() => {
      for (const path of this.saved.keys()) {
        if (now.has(path)) continue;
        this.sql.exec("DELETE FROM entries WHERE path = ?", path);
        this.sql.exec("DELETE FROM chunks WHERE path = ?", path);
      }
      for (const [path, e] of now) {
        const old = this.saved.get(path);
        const meta = old && old.type === e.type && old.mode === e.mode && old.target === e.target;
        const data = old?.data && e.data ? same(old.data, e.data) : !e.data && !old?.data;
        if (!meta) this.sql.exec("INSERT OR REPLACE INTO entries (path, type, mode, target) VALUES (?, ?, ?, ?)", path, e.type, e.mode, e.target ?? null);
        if (!data) {
          this.sql.exec("DELETE FROM chunks WHERE path = ?", path);
          for (let i = 0; e.data && i * CHUNK < e.data.length; i++) this.sql.exec("INSERT INTO chunks (path, idx, data) VALUES (?, ?, ?)", path, i, new Uint8Array(e.data.subarray(i * CHUNK, (i + 1) * CHUNK)));
        }
      }
    });
    this.saved = now;
  }

  exec(command, cwd, timeoutMs) {
    return this.run(async () => {
      await this.load();
      let r;
      try {
        r = await this.bash.exec(WRAPPER, { env: { GYSM_CMD: command, ...(cwd ? { GYSM_CWD: cwd } : {}) }, signal: AbortSignal.timeout(timeoutMs) });
      } catch (e) {
        r = { stdout: "", stderr: String(e?.message || e), exitCode: 1 };
      }
      let out = r.stdout;
      let end = cwd || `${HOME}/workspace`;
      const at = out.lastIndexOf(MARK);
      if (at !== -1) {
        end = out.slice(at + MARK.length).trim() || end;
        out = out.slice(0, at);
      }
      let err = r.stderr;
      let exitCode = r.exitCode;
      try {
        await this.save();
      } catch (e) {
        err += `\n${String(e?.message || e)}`;
        exitCode = 1;
      }
      return { output: err ? `${out.replace(/\n$/, "")}\n${err}` : out, exitCode, cwd: end };
    });
  }

  writeFiles(files) {
    return this.run(async () => {
      await this.load();
      for (const f of files) {
        const path = this.fs.resolvePath(HOME, f.path);
        await this.fs.mkdir(path.slice(0, path.lastIndexOf("/")) || "/", { recursive: true });
        await this.fs.writeFile(path, f.content);
      }
      await this.save();
    });
  }

  readFile(path) {
    return this.run(async () => {
      await this.load();
      try {
        const p = this.fs.resolvePath(HOME, path);
        if (!(await this.fs.stat(p)).isFile) return null;
        return new Uint8Array(await this.fs.readFileBuffer(p));
      } catch {
        return null;
      }
    });
  }
}
