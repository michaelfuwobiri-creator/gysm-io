import 'reflect-metadata';
import { createApp } from './ops-application';
async function bootstrap() {
  const app = await createApp();
  await app.listen(process.env.PORT || 3001);
}
bootstrap();
