import api from './axios.js';

export const repositoryApi = {
  /**
   * Register (or retrieve) a repository by its GitHub URL.
   * POST /api/v1/repositories
   * Returns { data: { repositoryId, created, indexingStatus, repository, latestJob } }
   */
  create(repoUrl) {
    return api.post('/api/v1/repositories', { repoUrl });
  },

  /**
   * Get a repository by its internal ID.
   * GET /api/v1/repositories/:id
   * Returns { data: { repository, latestJob } }
   */
  get(id) {
    return api.get(`/api/v1/repositories/${id}`);
  },

  /**
   * Get the file tree for a repository.
   * GET /api/v1/repositories/:id/tree?search=
   */
  getTree(id, search = '') {
    const params = search ? { search } : {};
    return api.get(`/api/v1/repositories/${id}/tree`, { params });
  },

  /**
   * Get statistics for a repository.
   * GET /api/v1/repositories/:id/statistics
   */
  getStatistics(id) {
    return api.get(`/api/v1/repositories/${id}/statistics`);
  },

  /**
   * Get raw file content from GitHub via backend proxy.
   * GET /api/v1/repositories/:id/files/content?path=
   */
  getFileContent(id, path) {
    return api.get(`/api/v1/repositories/${id}/files/content`, { params: { path } });
  },

  /**
   * Get architecture graph & dependency relationships.
   * GET /api/v1/repositories/:id/architecture
   */
  getArchitecture(id, params = {}) {
    return api.get(`/api/v1/repositories/${id}/architecture`, { params });
  },

  /**
   * Get extracted symbols with search and filters.
   * GET /api/v1/repositories/:id/symbols
   */
  getSymbols(id, params = {}) {
    return api.get(`/api/v1/repositories/${id}/symbols`, { params });
  },
};
