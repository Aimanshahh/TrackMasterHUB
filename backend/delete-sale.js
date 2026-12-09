import mongoose from 'mongoose';
import dotenv from 'dotenv';
dotenv.config();

// The exact ID from the 'jobs' collection
const recordId = "6b16980ca26d5f486dbb29c2"; 
const collectionName = "jobs"; 

async function deleteRecord() {
    await mongoose.connect(process.env.MONGO_URI);
    const db = mongoose.connection.db;
    
    const result = await db.collection(collectionName).deleteOne({ 
        _id: new mongoose.Types.ObjectId(recordId) 
    });

    if (result.deletedCount === 1) {
        console.log(`✅ Successfully deleted the mistaken job from the database.`);
    } else {
        console.log(`❌ Record not found (maybe it was already deleted).`);
    }
    process.exit(0);
}
deleteRecord();
