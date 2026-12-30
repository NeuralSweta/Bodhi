import api from './axios.js';

export const analysisApi = {
  /**
   * Trigger analysis for a repository.
   * POST /api/v1/repositories/:id/analyze
   * Returns 202 (new job) or 200 (reused/running)
   * Response: { data: { repositoryId, jobId, status, progress, currentStage, alreadyRunning, reused, job } }
   */
  startAnalysis(id, force = false) {
    return api.post(`/api/v1/repositories/${id}/analyze`, { force });
  },

  /**
   * Poll the status of an analysis job.
   * GET /api/v1/repositories/:id/jobs/:jobId
   * Returns { data: { job: { _id, status, progress, currentStage, stats, error, startedAt, completedAt } } }
   */
  getJobStatus(id, jobId) {
    return api.get(`/api/v1/repositories/${id}/jobs/${jobId}`);
  },

  /**
   * Cancel an active or queued analysis job.
   * POST /api/v1/repositories/:id/analyze/cancel
   */
  cancelAnalysis(id) {
    return api.post(`/api/v1/repositories/${id}/analyze/cancel`);
  },
};
