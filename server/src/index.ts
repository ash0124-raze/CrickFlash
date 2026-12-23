import { createAppRuntime } from './app.js';

async function main() {
  const runtime = await createAppRuntime();
  const port = await runtime.start();
  console.log(
    `[Krikbuzz Live] Instance ${runtime.config.instanceId} listening on http://localhost:${port} (db=${runtime.store.driver}, pubsub=${runtime.pubsub.kind}, simulator=${runtime.config.enableSimulator}, ai=${runtime.config.llmProvider})`
  );

  const shutdown = async () => {
    console.log('\n[Krikbuzz Live] Shutting down gracefully...');
    await runtime.stop();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

main().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
