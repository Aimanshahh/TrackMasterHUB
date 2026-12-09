import mongoose from 'mongoose';
import dotenv from 'dotenv';
dotenv.config();

const searchQuery = "zawar shah"; 

async function findRecord() {
    await mongoose.connect(process.env.MONGO_URI);
    const db = mongoose.connection.db;
    const collections = ['sales', 'jobs', 'customers', 'vehicles'];

    for (const colName of collections) {
        const collection = db.collection(colName);
        const results = await collection.find({
            $or: [
                { customerName: { $regex: searchQuery, $options: 'i' } },
                { name: { $regex: searchQuery, $options: 'i' } },
                { plateNumber: { $regex: "AA Ey 210", $options: 'i' } }
            ]
        }).toArray();

        if (results.length > 0) {
            console.log(`\n🔍 Found match in '${colName}' collection:`);
            results.forEach(r => console.log(`ID: ${r._id} | Data: ${JSON.stringify(r).substring(0, 100)}...`));
        }
    }
    process.exit(0);
}
findRecord();
