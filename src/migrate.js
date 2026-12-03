import { config } from "./config.js";
import { initializeDatabase, closeDb } from "./db.js";
import { log } from "./logger.js";

initializeDatabase(config.dbPath);
log.info("migrations_applied", { dbPath: config.dbPath });
closeDb();
