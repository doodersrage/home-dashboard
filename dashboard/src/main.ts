import { loadConfig } from "./config.ts";
import { createApp } from "./server.ts";

try {
  const config = loadConfig(process.env);
  const server = createApp(config);
  server.listen(config.port, () => console.log(`Home dashboard listening on port ${config.port}`));
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      server.close(() => process.exit(0));
      server.closeAllConnections();
    });
  }
} catch (err) {
  console.error(`Configuration error: ${(err as Error).message}`);
  process.exit(1);
}
