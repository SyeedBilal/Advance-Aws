import axios from 'axios';

// Base URL comes from env — swap to EC2 IP or ALB DNS without code changes
const BASE_URL = import.meta.env.VITE_API_URL || '';

const client = axios.create({
  baseURL: BASE_URL,
  timeout: 10000,
  headers: { 'Content-Type': 'application/json' },
});

// ── Request interceptor ────────────────────────────────────────────────────
client.interceptors.request.use((config) => {
  return config;
});

// ── Response interceptor ───────────────────────────────────────────────────
client.interceptors.response.use(
  (res) => res,
  (err) => {
    const message = err.response?.data?.error?.message || err.message || 'Network error';
    return Promise.reject(new Error(message));
  }
);

// ── Orders API ─────────────────────────────────────────────────────────────
export const ordersApi = {
  list: (params = {}) => client.get('/api/orders', { params }).then((r) => r.data),
  get: (id) => client.get(`/api/orders/${id}`).then((r) => r.data),
  create: (data) => client.post('/api/orders', data).then((r) => r.data),
};

// ── Health API ─────────────────────────────────────────────────────────────
export const healthApi = {
  check: () => client.get('/health').then((r) => r.data),
};

export default client;
