import mongoose from 'mongoose';

/**
 * Connect to MongoDB Atlas Cluster (reuses existing connection in serverless environments)
 */
const connectDB = async () => {
  if (mongoose.connection.readyState >= 1) {
    return mongoose.connection;
  }

  try {
    const conn = await mongoose.connect(process.env.MONGO_URI, {
      dbName: process.env.DB_NAME || 'projectVault',
    });
    console.log(`[MongoDB Atlas Connected]: Host -> ${conn.connection.host} | DB -> ${conn.connection.name}`);
    return conn;
  } catch (error) {
    console.error(`[MongoDB Connection Exception]: ${error.message}`);
    if (!process.env.VERCEL) {
      process.exit(1);
    }
    throw error;
  }
};

export default connectDB;
