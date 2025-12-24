// Redis Server chinese explain
// https://www.youtube.com/watch?v=6wlwxZcTqkU

// Import required modules:
// - express: Web framework for building HTTP APIs and handling requests/responses
// - morgan: HTTP request logger middleware for development (logs incoming requests)
// - randomUUID: Generates unique identifiers for jobs in the queue system
// - createClient/createCluster: Redis client creation functions for database operations
import express from "express";
import morgan from "morgan";
import { randomUUID } from "crypto";
import { createClient, createCluster } from "redis";

// Commented out legacy main function - this was the original simple Redis client example
// that demonstrated basic connect, set, get operations. It's kept for reference but not used
// in the current Express API implementation.

// Initialize Express application instance - this creates the web server framework
const app = express();

// Server port configuration:
// - Uses PORT environment variable if set (for deployment flexibility)
// - Defaults to 3000 for local development
// - Allows the application to run on different ports in different environments
const PORT = process.env.PORT || 3000;

// Default Time-To-Live for cached data in seconds:
// - Uses DEFAULT_TTL_SECONDS environment variable if set
// - Defaults to 3600 seconds (1 hour) for cache expiration
// - Controls how long cached data remains valid before being automatically removed
const DEFAULT_TTL_SECONDS = Number(process.env.DEFAULT_TTL_SECONDS) || 3600;

// Redis cluster configuration:
// - Reads REDIS_CLUSTER_NODES environment variable
// - Expected format: "host1:port1,host2:port2,host3:port3"
// - If not set, uses standalone Redis mode instead of cluster mode
const clusterNodes = process.env.REDIS_CLUSTER_NODES;

// Create Redis client function - handles both standalone and cluster configurations
// This function abstracts Redis connection logic to support different deployment scenarios:
// - Standalone Redis: Single Redis instance (development/local)
// - Redis Cluster: Multiple Redis nodes for high availability and scalability (production)
const createRedisConnection = () => {
  // Check if cluster mode is configured via environment variable
  if (clusterNodes) {
    // Parse cluster nodes from environment variable string format: "host1:port1,host2:port2"
    // Split by comma, trim whitespace, then split each node by colon to get host and port
    const nodes = clusterNodes.split(",").map((node) => {
      const [host, port] = node.trim().split(":");
      return { url: `redis://${host}:${port}` };
    });

    // Create Redis cluster client with multiple nodes for fault tolerance
    return createCluster({
      rootNodes: nodes, // Array of Redis cluster node URLs
      defaults: {
        socket: {
          // Exponential backoff reconnection strategy: retry delay increases with attempts
          // Math.min(retries * 50, 2000) means: 50ms, 100ms, 150ms... up to max 2000ms
          // This prevents overwhelming the server during connection issues
          reconnectStrategy: (retries) => Math.min(retries * 50, 2000),
        },
      },
    });
  }

  // Create standalone Redis client for single-instance deployments
  return createClient({
    // Use REDIS_URL environment variable or default to local Redis instance
    url: process.env.REDIS_URL || "redis://127.0.0.1:6379",
    socket: {
      // Same reconnection strategy as cluster for consistency
      reconnectStrategy: (retries) => Math.min(retries * 50, 2000),
    },
  });
};

// Create the Redis client instance using the factory function above
const redis = createRedisConnection();

// Set up Redis connection event handlers for monitoring and debugging:
// - "error": Logs any connection or operation errors
// - "connect": Logs when connection attempt starts
// - "ready": Logs when Redis client is fully ready for operations
redis.on("error", (err) => console.log("Redis Client Error:", err));
redis.on("connect", () => console.log("Connecting to Redis..."));
redis.on("ready", () => console.log("Redis Client Ready"));

// Establish connection to Redis - using top-level await (ES modules feature)
// This ensures Redis is connected before the server starts accepting requests
await redis.connect();

// Log successful connection with mode indication (standalone vs cluster)
console.log(
  clusterNodes
    ? "Connected to Redis Cluster successfully"
    : "Connected to Redis successfully"
);

// Configure Express middleware:
// - express.json(): Parses incoming JSON request bodies, making them available in req.body
// - morgan("dev"): HTTP request logger middleware that outputs colored logs for development
app.use(express.json());
app.use(morgan("dev"));

// Basic health check endpoint - GET /
// Returns API status and Redis mode (standalone/cluster) for monitoring
// This endpoint is useful for load balancers and monitoring systems to verify service health
app.get("/", (req, res) => {
  res.json({
    message: "Redis Demo API is running!",
    mode: clusterNodes ? "cluster" : "standalone",
  });
});

// Redis-specific health check endpoint - GET /api/health/redis
// Performs actual Redis connectivity test using ping and retrieves server info
// Uses Promise.all to execute both operations concurrently for better performance
// Returns Redis ping response ("PONG") and server information for detailed monitoring
app.get("/api/health/redis", async (_req, res) => {
  try {
    const [ping, info] = await Promise.all([redis.ping(), redis.info()]);
    res.json({ status: ping, info });
  } catch (error) {
    console.error("Redis health check failed:", error);
    res.status(500).json({ error: "Redis health check failed" });
  }
});

// Example: Get users with caching - GET /api/users
// Demonstrates cache-aside pattern: check cache first, then compute/fallback to database
// This is the most common caching strategy for read-heavy applications
// Benefits: Reduces database load, improves response times for frequently accessed data
app.get("/api/users", async (req, res) => {
  try {
    // First, attempt to retrieve users data from Redis cache using the key "users"
    const cached = await redis.get("users");

    // If cache hit (data exists in Redis), return it immediately without hitting database
    if (cached) {
      console.log("Returning cached users");
      return res.json(JSON.parse(cached));
    }

    // Cache miss - simulate expensive database query (replace with actual DB call in production)
    // In real application, this would be: const users = await db.query("SELECT * FROM users");
    const users = [
      { id: 1, name: "John Doe", email: "john@example.com" },
      { id: 2, name: "Jane Smith", email: "jane@example.com" },
      { id: 3, name: "Bob Johnson", email: "bob@example.com" },
    ];

    // Store the result in cache for 1 hour (3600 seconds) to serve future requests faster
    // setEx combines SET and EXPIRE commands for atomic operation with TTL
    await redis.setEx("users", 3600, JSON.stringify(users));
    console.log("Users cached for 1 hour");

    res.json(users);
  } catch (error) {
    console.error("Error fetching users:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Example: Set a key-value pair - POST /api/cache
// Generic caching endpoint that accepts any key-value pair with optional TTL
// Body: { "key": "mykey", "value": "myvalue", "ttl": 300 } (TTL in seconds, optional)
// Uses nullish coalescing (??) to fallback to DEFAULT_TTL_SECONDS if ttl not provided
app.post("/api/cache", async (req, res) => {
  try {
    const { key, value, ttl } = req.body;

    // Input validation - ensure required fields are present
    if (!key || value === undefined) {
      return res.status(400).json({ error: "Key and value are required" });
    }

    // Determine TTL: use provided ttl or default to 1 hour
    const effectiveTtl = ttl ?? DEFAULT_TTL_SECONDS;

    // Store the key-value pair with expiration time
    // JSON.stringify converts objects/arrays to strings for Redis storage
    await redis.setEx(key, effectiveTtl, JSON.stringify(value));

    res.json({ message: "Value cached successfully", key });
  } catch (error) {
    console.error("Error caching value:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Queue: enqueue a job - POST /api/queue
// Demonstrates job queuing using Redis Lists as a FIFO (First In, First Out) queue
// Body: any JSON payload to be queued (e.g., { "task": "send_email", "to": "user@example.com" })
// Uses lPush (left push) to add jobs to the front of the list for FIFO behavior
// Returns the queued job object with generated UUID and timestamp for tracking
app.post("/api/queue", async (req, res) => {
  try {
    // Create job object with unique ID, the request payload, and current timestamp
    const job = { id: randomUUID(), payload: req.body, ts: Date.now() };

    // Add job to the left side of Redis list "jobs:queue" (FIFO: newest jobs at front)
    // lPush adds to head of list, so rPop will remove from tail (oldest jobs first)
    await redis.lPush("jobs:queue", JSON.stringify(job));

    res.json({ message: "Job enqueued", job });
  } catch (error) {
    console.error("Error enqueuing job:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Queue: pull next job (non-blocking demo) - POST /api/queue/next
// Retrieves and removes the next job from the queue using FIFO ordering
// Returns 204 No Content if queue is empty (no jobs available)
// Uses rPop (right pop) to remove from tail of list, matching lPush FIFO pattern
// In production, this would typically be polled by worker processes
app.post("/api/queue/next", async (_req, res) => {
  try {
    // Remove and return the last element from the "jobs:queue" list (oldest job)
    const jobStr = await redis.rPop("jobs:queue");

    // If no job in queue, return 204 No Content (empty queue)
    if (!jobStr) {
      return res.status(204).end();
    }

    // Parse and return the job object
    res.json(JSON.parse(jobStr));
  } catch (error) {
    console.error("Error pulling job:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Token bucket rate limiter - GET /api/ratelimit/:id?limit=10&window=60
// Implements sliding window rate limiting using Redis atomic operations
// Query params: limit (requests per window), window (window size in seconds)
// Key format: rl:{id}:{window_timestamp} - creates per-window buckets
// Benefits: Prevents API abuse, ensures fair resource usage, protects against DoS
app.get("/api/ratelimit/:id", async (req, res) => {
  // Extract client identifier from URL parameter (e.g., user ID, IP address)
  const { id } = req.params;

  // Get rate limit parameters from query string, with sensible defaults
  const limit = Number(req.query.limit) || 10; // Max requests per window
  const windowSec = Number(req.query.window) || 60; // Window size in seconds

  // Create sliding window bucket key: includes window timestamp for automatic expiration
  // Math.floor(Date.now() / 1000 / windowSec) creates time buckets (e.g., every 60 seconds)
  const bucketKey = `rl:${id}:${Math.floor(Date.now() / 1000 / windowSec)}`;

  try {
    // Atomically increment counter for this client in current time window
    const current = await redis.incr(bucketKey);

    // If this is the first request in this window, set expiration time
    // This ensures the key automatically expires when the window ends
    if (current === 1) {
      await redis.expire(bucketKey, windowSec);
    }

    // Check if request limit exceeded for this window
    if (current > limit) {
      // Return 429 Too Many Requests with rate limit information
      return res
        .status(429)
        .json({ error: "Rate limit exceeded", remaining: 0, limit });
    }

    // Request allowed - return success with remaining quota information
    res.json({ ok: true, remaining: limit - current, limit });
  } catch (error) {
    console.error("Rate limit error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Example: Get a cached value - GET /api/cache/:key
// Retrieves a previously cached value by its key
// Returns 404 if key doesn't exist in cache
// Useful for checking if specific cached data exists
app.get("/api/cache/:key", async (req, res) => {
  try {
    const { key } = req.params;

    // Attempt to retrieve the cached value
    const cached = await redis.get(key);

    // If key exists in cache, parse and return it
    if (cached) {
      return res.json({ key, value: JSON.parse(cached) });
    }

    // Key not found in cache
    res.status(404).json({ error: "Key not found in cache" });
  } catch (error) {
    console.error("Error getting cached value:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Example: Delete a cached value - DELETE /api/cache/:key
// Removes a cached key-value pair from Redis
// Returns success if key existed and was deleted, 404 if key didn't exist
// Useful for cache invalidation when data becomes stale
app.delete("/api/cache/:key", async (req, res) => {
  try {
    const { key } = req.params;

    // Attempt to delete the key - returns 1 if deleted, 0 if key didn't exist
    const deleted = await redis.del(key);

    // If deletion was successful (key existed)
    if (deleted) {
      return res.json({ message: "Key deleted successfully", key });
    }

    // Key didn't exist in cache
    res.status(404).json({ error: "Key not found in cache" });
  } catch (error) {
    console.error("Error deleting cached value:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Example: Increment counter - POST /api/counter/increment
// Demonstrates Redis atomic counter operations using INCR command
// Body: { "key": "mycounter" } (optional, defaults to "counter")
// INCR is atomic, thread-safe, and very fast - perfect for counters
// Common use cases: page views, API call counts, user actions tracking
app.post("/api/counter/increment", async (req, res) => {
  try {
    // Extract counter key from request body, default to "counter" if not provided
    const { key = "counter" } = req.body;

    // Atomically increment the counter and return the new value
    // INCR command is atomic - no race conditions even with concurrent requests
    const count = await redis.incr(key);

    res.json({ key, count });
  } catch (error) {
    console.error("Error incrementing counter:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Example: Get counter value - GET /api/counter/:key
// Retrieves the current value of a counter
// Returns 0 if counter doesn't exist (counters start at 0)
// Useful for displaying statistics, monitoring usage, etc.
app.get("/api/counter/:key", async (req, res) => {
  try {
    const { key } = req.params;

    // Get the counter value from Redis
    const count = await redis.get(key);

    // Parse to integer, defaulting to 0 if key doesn't exist
    // Redis counters are strings, so we convert to number for JSON response
    res.json({ key, count: count ? parseInt(count) : 0 });
  } catch (error) {
    console.error("Error getting counter:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Start the Express server and begin accepting HTTP requests
// app.listen() binds to the specified port and starts the HTTP server
// The callback function executes once the server is successfully listening
app.listen(PORT, () => {
  console.log(`Server is running on http://localhost:${PORT}`);
});

// Graceful shutdown handlers - ensure clean disconnection from Redis before exit
// SIGINT: Triggered by Ctrl+C in terminal (development shutdown)
// SIGTERM: Triggered by process managers like systemd, Docker, etc. (production shutdown)

// Handle SIGINT (Ctrl+C) - common in development environments
process.on("SIGINT", async () => {
  console.log("\nShutting down gracefully...");

  // Properly close Redis connection before exiting
  // This ensures all pending operations complete and connection is cleaned up
  await redis.quit();

  // Exit with code 0 (success) after graceful shutdown
  process.exit(0);
});

// Handle SIGTERM - used by process managers for controlled shutdowns
process.on("SIGTERM", async () => {
  console.log("\nShutting down gracefully...");

  // Same graceful shutdown procedure as SIGINT
  await redis.quit();
  process.exit(0);
});
