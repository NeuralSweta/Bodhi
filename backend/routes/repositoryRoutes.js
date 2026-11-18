const express = require("express");

// Create a router
const router = express.Router();

// Import controller function
const { analyzeRepository } = require("../controllers/repositoryController");

// Define POST route
router.post("/analyze", analyzeRepository);

module.exports = router;