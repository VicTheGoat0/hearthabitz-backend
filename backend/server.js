require("dotenv").config();

const app = require("./src/app");
const initializeTables = require("./src/initdb");

const PORT = Number.parseInt(process.env.PORT || "3000", 10);

// Initialize DB tables on server start, then listen.
(async () => {
  await initializeTables();
  app.listen(PORT, () => {
    console.log(`HeartHabitz Backend running on port ${PORT}`);
  });
})();
