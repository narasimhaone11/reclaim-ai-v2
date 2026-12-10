import { createServer } from 'node:http';
import { config as loadDotenv } from 'dotenv';
import { createApp } from './src/server/app.ts';
import { loadServerConfig } from './src/server/config/env.ts';

loadDotenv({ path: ['.env.local', '.env'], quiet: true });

async function startServer(): Promise<void> {
  const config = loadServerConfig();
  const server = createServer();
  server.on('request', await createApp(config, {}, server));
  server.listen(config.port, '0.0.0.0', () => {
    console.log(
      `Reclaim AI server listening on http://0.0.0.0:${config.port} (${config.nodeEnv})`,
    );
  });

  const shutdown = (signal: string) => {
    console.info(`Received ${signal}; shutting down Reclaim AI server gracefully.`);
    server.close(() => {
      process.exit(0);
    });
    setTimeout(() => {
      process.exit(1);
    }, 10_000).unref();
  };

  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error('Failed to start Reclaim AI server:', err);
  process.exit(1);
});
