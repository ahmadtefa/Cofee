const { NestFactory } = require('@nestjs/core');
const { AppModule } = require('/workspace/cofee/backend/dist/app.module');
(async () => {
  const app = await NestFactory.create(AppModule, { logger: ['error', 'warn'] });
  await app.listen(Number(process.env.PORT || 3311), '0.0.0.0');
  console.log('up on', process.env.PORT || 3311);
})();
