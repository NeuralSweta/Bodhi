import axios from 'axios';

const api = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000',
  timeout: 65000,
  headers: { 'Content-Type': 'application/json' },
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (!error.response) {
      // Network error or timeout
      const msg = error.code === 'ECONNABORTED'
        ? 'Request timed out. The backend may be slow or unreachable.'
        : 'Cannot reach the backend server. Make sure it is running on port 5000.';
      error.friendlyMessage = msg;
    }
    return Promise.reject(error);
  }
);

export default api;

