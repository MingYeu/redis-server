import express from "express";
import { createClient } from "redis";

// async function main() {
//     //   const client = createClient();
//     const client = createClient({
//       url: "redis://127.0.0.1:6379",
//     });

//     client.on("error", (err) => console.log("Redis Error:", err));

//     await client.connect();

//     console.log("Connected to Redis");

//     // Write data
//     await client.set("count", "1");

//     // Read data
//     const count = await client.get("count");
//     console.log("Value:", count);

//     await client.quit();
//   }

//   main();

const app = express();
const PORT = process.env.PORT || 3000;

// Create Redis client
const redis = createClient({
  url: process.env.REDIS_URL || "redis://127.0.0.1:6379",
});

// Handle Redis connection errors
redis.on("error", (err) => console.log("Redis Client Error:", err));
redis.on("connect", () => console.log("Connecting to Redis..."));
redis.on("ready", () => console.log("Redis Client Ready"));

// Connect to Redis
await redis.connect();
console.log("Connected to Redis successfully");

// Middleware
app.use(express.json());

// Health check endpoint
app.get("/", (req, res) => {
  res.json({ message: "Redis Demo API is running!" });
});

// Example: Get users with caching
app.get("/api/users", async (req, res) => {
  try {
    // Try to get from cache
    const cached = await redis.get("users");

    if (cached) {
      console.log("Returning cached users");
      return res.json(JSON.parse(cached));
    }

    // Simulate database query (replace with actual DB query)
    const users = [
      { id: 1, name: "John Doe", email: "john@example.com" },
      { id: 2, name: "Jane Smith", email: "jane@example.com" },
      { id: 3, name: "Bob Johnson", email: "bob@example.com" },
    ];

    // Cache for 1 hour (3600 seconds)
    await redis.setEx("users", 3600, JSON.stringify(users));
    console.log("Users cached for 1 hour");

    res.json(users);
  } catch (error) {
    console.error("Error fetching users:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Example: Set a key-value pair
app.post("/api/cache", async (req, res) => {
  try {
    const { key, value, ttl } = req.body;

    if (!key || value === undefined) {
      return res.status(400).json({ error: "Key and value are required" });
    }

    if (ttl) {
      await redis.setEx(key, ttl, JSON.stringify(value));
    } else {
      await redis.set(key, JSON.stringify(value));
    }

    res.json({ message: "Value cached successfully", key });
  } catch (error) {
    console.error("Error caching value:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Example: Get a cached value
app.get("/api/cache/:key", async (req, res) => {
  try {
    const { key } = req.params;
    const cached = await redis.get(key);

    if (cached) {
      return res.json({ key, value: JSON.parse(cached) });
    }

    res.status(404).json({ error: "Key not found in cache" });
  } catch (error) {
    console.error("Error getting cached value:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Example: Delete a cached value
app.delete("/api/cache/:key", async (req, res) => {
  try {
    const { key } = req.params;
    const deleted = await redis.del(key);

    if (deleted) {
      return res.json({ message: "Key deleted successfully", key });
    }

    res.status(404).json({ error: "Key not found in cache" });
  } catch (error) {
    console.error("Error deleting cached value:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Example: Increment counter
app.post("/api/counter/increment", async (req, res) => {
  try {
    const { key = "counter" } = req.body;
    const count = await redis.incr(key);
    res.json({ key, count });
  } catch (error) {
    console.error("Error incrementing counter:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Example: Get counter value
app.get("/api/counter/:key", async (req, res) => {
  try {
    const { key } = req.params;
    const count = await redis.get(key);
    res.json({ key, count: count ? parseInt(count) : 0 });
  } catch (error) {
    console.error("Error getting counter:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Start server
app.listen(PORT, () => {
  console.log(`Server is running on http://localhost:${PORT}`);
});

// Graceful shutdown
process.on("SIGINT", async () => {
  console.log("\nShutting down gracefully...");
  await redis.quit();
  process.exit(0);
});

process.on("SIGTERM", async () => {
  console.log("\nShutting down gracefully...");
  await redis.quit();
  process.exit(0);
});
