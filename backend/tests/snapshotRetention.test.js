const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const env = require("../src/config/env");
const AnalysisJob = require("../src/models/AnalysisJob");
const RepositoryFile = require("../src/models/RepositoryFile");
const CodeSymbol = require("../src/models/CodeSymbol");
const CodeRelationship = require("../src/models/CodeRelationship");
const CodeChunk = require("../src/models/CodeChunk");
const {
    computeRetainedSnapshotVersions,
    cleanupOtherSnapshotVersions
} = require("../src/modules/analysis/analysis.service");

describe("Phase 3.1.1: Snapshot Retention Policy", () => {
    it("defaults SNAPSHOT_RETENTION_COUNT to 2 within safe bounds", () => {
        assert.equal(typeof env.SNAPSHOT_RETENTION_COUNT, "number");
        assert.ok(Number.isInteger(env.SNAPSHOT_RETENTION_COUNT));
        assert.ok(env.SNAPSHOT_RETENTION_COUNT >= 1 && env.SNAPSHOT_RETENTION_COUNT <= 20);
        if (!process.env.SNAPSHOT_RETENTION_COUNT) {
            assert.equal(env.SNAPSHOT_RETENTION_COUNT, 2);
        }
    });

    it("retains active snapshot plus newest completed versions up to retentionCount", () => {
        // v3 activation preserves v2 when retentionCount=2
        assert.deepEqual(
            computeRetainedSnapshotVersions({ activeVersion: 3, completedVersions: [1, 2], retentionCount: 2 }),
            [3, 2]
        );
        // retentionCount=3 retains [4, 3, 2] and drops 1
        assert.deepEqual(
            computeRetainedSnapshotVersions({ activeVersion: 4, completedVersions: [1, 2, 3], retentionCount: 3 }),
            [4, 3, 2]
        );
        // retentionCount=1 retains only active snapshot
        assert.deepEqual(
            computeRetainedSnapshotVersions({ activeVersion: 3, completedVersions: [1, 2], retentionCount: 1 }),
            [3]
        );
        // Clamps below 1 to 1 and above 20 to 20
        assert.deepEqual(
            computeRetainedSnapshotVersions({ activeVersion: 3, completedVersions: [1, 2], retentionCount: 0 }),
            [3]
        );
        // Active snapshot is always retained even if not in completedVersions
        assert.deepEqual(
            computeRetainedSnapshotVersions({ activeVersion: 5, completedVersions: [2, 3, 4], retentionCount: 2 }),
            [5, 4]
        );
        // Ignores null/0/negative versions
        assert.deepEqual(
            computeRetainedSnapshotVersions({ activeVersion: 3, completedVersions: [null, 0, -1, 2], retentionCount: 2 }),
            [3, 2]
        );
    });

    it("cleans all four snapshot-scoped collections with repository-scoped $nin retained filter", async () => {
        const origJobFind = AnalysisJob.find;
        const origFileDelete = RepositoryFile.deleteMany;
        const origSymDelete = CodeSymbol.deleteMany;
        const origRelDelete = CodeRelationship.deleteMany;
        const origChunkDelete = CodeChunk.deleteMany;

        const recordedDeletes = [];
        const recordDelete = (collection) => async (filter) => {
            recordedDeletes.push({ collection, filter });
            return { deletedCount: 0 };
        };

        let capturedJobQuery = null;
        AnalysisJob.find = (q) => {
            capturedJobQuery = q;
            return {
                select: () => ({
                    lean: async () => [
                        { indexVersion: 1 },
                        { indexVersion: 2 }
                    ]
                })
            };
        };
        RepositoryFile.deleteMany = recordDelete("RepositoryFile");
        CodeSymbol.deleteMany = recordDelete("CodeSymbol");
        CodeRelationship.deleteMany = recordDelete("CodeRelationship");
        CodeChunk.deleteMany = recordDelete("CodeChunk");

        try {
            const retained = await cleanupOtherSnapshotVersions("repo-123", 3, {
                retentionCount: 2,
                previousActiveVersion: 2
            });

            assert.deepEqual(retained, [3, 2]);
            // Only queries completed jobs for THIS repository
            assert.deepEqual(capturedJobQuery, {
                repositoryId: "repo-123",
                status: "completed",
                indexVersion: { $gte: 1 }
            });

            // All 4 collections cleaned with exact same repository-scoped filter
            assert.equal(recordedDeletes.length, 4);
            const names = recordedDeletes.map((d) => d.collection).sort();
            assert.deepEqual(names, ["CodeChunk", "CodeRelationship", "CodeSymbol", "RepositoryFile"]);
            for (const entry of recordedDeletes) {
                assert.deepEqual(entry.filter, {
                    repositoryId: "repo-123",
                    indexVersion: { $nin: [3, 2] }
                });
            }
        } finally {
            AnalysisJob.find = origJobFind;
            RepositoryFile.deleteMany = origFileDelete;
            CodeSymbol.deleteMany = origSymDelete;
            CodeRelationship.deleteMany = origRelDelete;
            CodeChunk.deleteMany = origChunkDelete;
        }
    });

    it("preserves previousActiveVersion when no prior completed jobs record indexVersion", async () => {
        const origJobFind = AnalysisJob.find;
        const origFileDelete = RepositoryFile.deleteMany;
        const origSymDelete = CodeSymbol.deleteMany;
        const origRelDelete = CodeRelationship.deleteMany;
        const origChunkDelete = CodeChunk.deleteMany;

        AnalysisJob.find = () => ({ select: () => ({ lean: async () => [] }) });
        const filters = [];
        const stub = async (f) => { filters.push(f); return { deletedCount: 0 }; };
        RepositoryFile.deleteMany = stub;
        CodeSymbol.deleteMany = stub;
        CodeRelationship.deleteMany = stub;
        CodeChunk.deleteMany = stub;

        try {
            const retained = await cleanupOtherSnapshotVersions("repo-legacy", 3, {
                retentionCount: 2,
                previousActiveVersion: 2
            });
            assert.deepEqual(retained, [3, 2]);
            assert.deepEqual(filters[0], {
                repositoryId: "repo-legacy",
                indexVersion: { $nin: [3, 2] }
            });
        } finally {
            AnalysisJob.find = origJobFind;
            RepositoryFile.deleteMany = origFileDelete;
            CodeSymbol.deleteMany = origSymDelete;
            CodeRelationship.deleteMany = origRelDelete;
            CodeChunk.deleteMany = origChunkDelete;
        }
    });
});
