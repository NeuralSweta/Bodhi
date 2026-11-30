
require('dotenv').config();
const mongoose = require('mongoose');

async function verifyDatabase() {
    try {
        await mongoose.connect(process.env.MONGODB_URI);

        const db = mongoose.connection.db;

        const repositories = [
            {
                name: 'React',
                id: '6b0c1e58187d2b05cffdbc97',
            },
            {
                name: 'Bodhi',
                id: '6b0c1a4e187d2b05cffdbc77',
            },
        ];

        for (const repo of repositories) {
            const repositoryId = new mongoose.Types.ObjectId(repo.id);

            console.log(`\n========== ${repo.name} ==========`);

            for (const collectionName of [
                'repository_files',
                'code_symbols',
                'code_relationships',
            ]) {
                const count = await db
                    .collection(collectionName)
                    .countDocuments({ repositoryId });

                console.log(`${collectionName}: ${count}`);
            }

            const statuses = await db
                .collection('repository_files')
                .aggregate([
                    { $match: { repositoryId } },
                    {
                        $group: {
                            _id: '$parseStatus',
                            count: { $sum: 1 },
                        },
                    },
                ])
                .toArray();

            console.log('Parse statuses:', statuses);
        }
    } catch (error) {
        console.error('Verification failed:', error.message);
    } finally {
        await mongoose.disconnect();
    }
}

verifyDatabase();
