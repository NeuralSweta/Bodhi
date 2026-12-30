const Repository = require("../../models/Repository");
const CodeChunk = require("../../models/CodeChunk");
const ApiError = require("../../utils/ApiError");
const { getActiveEmbeddingContract, embedTexts } = require("../../services/ai/aiRouter.service");

const isChunkCompatibleWithContract = (chunk, contract) => {
    if (!Array.isArray(chunk.embedding) || chunk.embedding.length === 0) return false;
    if (chunk.embeddingProvider !== contract.provider) return false;
    if (chunk.embeddingModel !== contract.model) return false;
    if (chunk.embeddingVersion !== contract.version) return false;
    if (contract.dimension && chunk.embedding.length !== contract.dimension) return false;
    return true;
};

const inFlightReembeds = new Map();

/**
 * Re-embeds stale or mismatched chunks for a repository without destroying existing
 * working embeddings if the embedding provider fails mid-way.
 * Coalesces concurrent requests for the same repositoryId to avoid duplicate API calls and write races.
 */
const reembedRepositoryChunks = async (repositoryId, options = {}) => {
    const key = String(repositoryId);
    if (inFlightReembeds.has(key)) {
        return inFlightReembeds.get(key);
    }

    const promise = _executeReembed(repositoryId, options).finally(() => {
        inFlightReembeds.delete(key);
    });
    inFlightReembeds.set(key, promise);
    return promise;
};

const _executeReembed = async (repositoryId, { batchSize = 32, onProgress, signal } = {}) => {
    const repository = await Repository.findById(repositoryId);
    if (!repository) {
        throw new ApiError(404, "Repository not found", "REPOSITORY_NOT_FOUND");
    }

    const contract = getActiveEmbeddingContract();
    const chunkQuery = {
        repositoryId: repository._id,
        ...(repository.activeIndexVersion ? { indexVersion: repository.activeIndexVersion } : {})
    };

    const chunks = await CodeChunk.find(chunkQuery)
        .select("_id filePath summary importsHeader content embedding embeddingProvider embeddingModel embeddingDimension embeddingVersion")
        .lean();

    const staleChunks = chunks.filter((c) => !isChunkCompatibleWithContract(c, contract));
    if (staleChunks.length === 0) {
        const meta = repository.embeddingMetadata || {};
        const firstChunkDim = chunks.find((c) => Array.isArray(c.embedding) && c.embedding.length > 0)?.embedding.length;
        const expectedDim = firstChunkDim || contract.dimension || meta.dimension || 0;
        const metadataMatches =
            meta.provider === contract.provider &&
            meta.model === contract.model &&
            meta.version === contract.version &&
            (!expectedDim || meta.dimension === expectedDim);

        if (!metadataMatches && chunks.length > 0) {
            repository.embeddingMetadata = {
                provider: contract.provider,
                model: contract.model,
                dimension: expectedDim,
                version: contract.version,
                taskType: "RETRIEVAL_DOCUMENT",
                latencyMs: 0,
                updatedAt: new Date()
            };
            await repository.save();
        }

        return {
            totalChunks: chunks.length,
            reembeddedCount: 0,
            skippedCount: chunks.length,
            failedCount: 0,
            contract: chunks.length > 0 ? repository.embeddingMetadata : contract
        };
    }

    let reembeddedCount = 0;
    let failedCount = 0;
    let resolvedDimension = contract.dimension || 0;
    let totalLatencyMs = 0;
    const pendingOps = [];

    for (let i = 0; i < staleChunks.length; i += batchSize) {
        if (signal?.aborted) {
            throw new ApiError(499, "Re-embedding cancelled", "REQUEST_CANCELLED");
        }

        const batch = staleChunks.slice(i, i + batchSize);
        const texts = batch.map((c) => `${c.filePath}\n${c.summary || ""}\n${c.importsHeader || ""}\n${c.content}`);

        try {
            const embedResult = await embedTexts(texts, {
                strict: true,
                taskType: "RETRIEVAL_DOCUMENT",
                signal
            });
            totalLatencyMs += Number(embedResult.latencyMs || 0);

            if (
                !Array.isArray(embedResult.embeddings) ||
                embedResult.embeddings.length !== batch.length
            ) {
                throw new Error("Embedding batch size mismatch");
            }

            const now = new Date();
            for (let j = 0; j < batch.length; j++) {
                const vec = embedResult.embeddings[j];
                if (!Array.isArray(vec) || vec.length === 0 || !vec.every(Number.isFinite)) {
                    throw new Error(`Invalid or omitted embedding vector at batch index ${j}`);
                }
                resolvedDimension = vec.length;

                pendingOps.push({
                    updateOne: {
                        filter: { _id: batch[j]._id },
                        update: {
                            $set: {
                                embedding: vec,
                                embeddingProvider: embedResult.provider,
                                embeddingModel: embedResult.model,
                                embeddingDimension: vec.length,
                                embeddingVersion: embedResult.version,
                                embeddingTaskType: embedResult.taskType || "RETRIEVAL_DOCUMENT",
                                embeddedAt: now
                            }
                        }
                    }
                });
            }
        } catch (err) {
            failedCount = staleChunks.length;
            // Zero active embeddings overwritten because bulkWrite runs only after all batches validate
            return {
                totalChunks: chunks.length,
                reembeddedCount: 0,
                failedCount,
                error: err.message,
                contract
            };
        }

        if (typeof onProgress === "function") {
            onProgress({ processed: Math.min(staleChunks.length, i + batch.length), total: staleChunks.length });
        }
    }

    if (pendingOps.length > 0) {
        try {
            await CodeChunk.bulkWrite(pendingOps, { ordered: false });
            reembeddedCount = pendingOps.length;
        } catch (err) {
            return {
                totalChunks: chunks.length,
                reembeddedCount: 0,
                failedCount: staleChunks.length,
                error: err.message,
                contract
            };
        }
    }

    repository.embeddingMetadata = {
        provider: contract.provider,
        model: contract.model,
        dimension: resolvedDimension || contract.dimension,
        version: contract.version,
        taskType: "RETRIEVAL_DOCUMENT",
        latencyMs: totalLatencyMs,
        updatedAt: new Date()
    };
    await repository.save();

    return {
        totalChunks: chunks.length,
        reembeddedCount,
        skippedCount: chunks.length - staleChunks.length,
        failedCount,
        contract: repository.embeddingMetadata
    };
};

module.exports = {
    isChunkCompatibleWithContract,
    reembedRepositoryChunks
};
