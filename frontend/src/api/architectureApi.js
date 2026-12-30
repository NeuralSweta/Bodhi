import api from './axios.js';

export const architectureApi = {
  /**
   * Snapshot-scoped static dependency graph.
   * GET /api/v1/repositories/:id/graph
   */
  getStaticGraph(repositoryId, { indexVersion, includeExternal = false, relationshipType = '' } = {}) {
    const params = { includeExternal };
    if (indexVersion) params.indexVersion = indexVersion;
    if (relationshipType) params.relationshipType = relationshipType;
    return api.get(`/api/v1/repositories/${repositoryId}/graph`, { params });
  },

  /**
   * Deterministic circular dependency detection (Tarjan SCC).
   * GET /api/v1/repositories/:id/cycles
   */
  getCycles(repositoryId, { indexVersion, relationshipType = 'imports' } = {}) {
    const params = {};
    if (indexVersion) params.indexVersion = indexVersion;
    if (relationshipType && relationshipType !== 'all') params.relationshipType = relationshipType;
    return api.get(`/api/v1/repositories/${repositoryId}/cycles`, { params });
  },

  /**
   * Reverse dependency static potential impact analysis.
   * GET /api/v1/repositories/:id/impact
   */
  getImpact(repositoryId, { targetPath, indexVersion, maxDepth = 10, relationshipType = '' } = {}) {
    const params = { targetPath, maxDepth };
    if (indexVersion) params.indexVersion = indexVersion;
    if (relationshipType && relationshipType !== 'all') params.relationshipType = relationshipType;
    return api.get(`/api/v1/repositories/${repositoryId}/impact`, { params });
  },

  /**
   * Architecture snapshot diff between two indexVersion snapshots of the same repository.
   * GET /api/v1/repositories/:id/diff
   */
  getSnapshotDiff(repositoryId, { baseVersion, targetVersion, includeExternal = false } = {}) {
    return api.get(`/api/v1/repositories/${repositoryId}/diff`, {
      params: { baseVersion, targetVersion, includeExternal },
    });
  },

  /**
   * Evidence-grounded static Route -> Controller -> Service -> Model flows.
   * GET /api/v1/repositories/:id/flows
   */
  getFlows(repositoryId, { version, route = '', maxDepth = 5 } = {}) {
    const params = { maxDepth };
    if (version) params.version = version;
    if (route) params.route = route;
    return api.get(`/api/v1/repositories/${repositoryId}/flows`, { params });
  },

  /**
   * Stateless Git diff intelligence & evidence-grounded change review.
   * POST /api/v1/repositories/:id/change-review
   */
  analyzeChangeReview(repositoryId, { diff, version, maxDepth = 10 } = {}) {
    const body = { diff, maxDepth };
    if (version) body.version = version;
    return api.post(`/api/v1/repositories/${repositoryId}/change-review`, body);
  },

  /**
   * Snapshot-scoped deterministic architectural health & hotspot analysis.
   * GET /api/v1/repositories/:id/health
   */
  getHealth(repositoryId, { version } = {}) {
    const params = {};
    if (version) params.version = version;
    return api.get(`/api/v1/repositories/${repositoryId}/health`, { params });
  },
};
