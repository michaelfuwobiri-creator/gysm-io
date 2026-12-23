import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { createModule, configureApp } from './ops-application';
async function bootstrap() {
  const app = await NestFactory.create(createModule(), { rawBody:true, bodyParser:false });
  configureApp(app);
  await app.listen(process.env.PORT || 3001);
}
bootstrap();
