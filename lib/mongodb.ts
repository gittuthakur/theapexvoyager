import mongoose from 'mongoose';

interface MongooseCache {
  conn: typeof mongoose | null;
  promise: Promise<typeof mongoose> | null;
}

// Next.js hot-reloads modules in dev, which would otherwise open a fresh connection
// on every request — stash the connection on `global` so it survives module reloads.
declare global {
  // eslint-disable-next-line no-var
  var mongooseCache: MongooseCache | undefined;
}

const cache: MongooseCache = global.mongooseCache ?? { conn: null, promise: null };
global.mongooseCache = cache;

export async function connectDB(): Promise<typeof mongoose> {
  if (cache.conn) {
    return cache.conn;
  }

  if (!cache.promise) {
    const MONGODB_URI = process.env.MONGODB_URI;
    if (!MONGODB_URI) {
      throw new Error('Missing MONGODB_URI environment variable');
    }
    cache.promise = mongoose.connect(MONGODB_URI, {
      bufferCommands: false,
      // A Cloud Run preview uses a read-only catalogue database account. Disable
      // Mongoose's automatic index creation there; production schema/index migrations
      // remain an explicit owner-controlled operation.
      autoIndex: process.env.CLOUD_RUN_PREVIEW !== 'true'
    });
  }

  try {
    cache.conn = await cache.promise;
  } catch (error) {
    cache.promise = null;
    throw error;
  }
  return cache.conn;
}
