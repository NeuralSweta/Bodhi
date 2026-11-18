const express = require("express");

// Import repository routes
const repositoryRoutes = require("./routes/repositoryRoutes");

const app = express();

const PORT = 5000;

// Middleware to parse JSON request bodies
app.use(express.json());

// Connect repository routes
app.use("/api/repository", repositoryRoutes);

// Start server
app.listen(PORT, () => {
    console.log(`Bodhi server is running on port ${PORT}`);
});