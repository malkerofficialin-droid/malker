import { Hono } from 'hono';
import { cors } from 'hono/cors';
import type { AppContextEnv } from './types';
import { getAllowedOrigins } from './middleware/auth';
import { authRoutes } from './routes/auth';
import { dashboardRoutes } from './routes/dashboard';
import { productRoutes } from './routes/products';
import { saleRoutes } from './routes/sales';
import { purchaseRoutes } from './routes/purchases';
import { expenseRoutes } from './routes/expenses';
import { supplierRoutes } from './routes/suppliers';
import { customerRoutes } from './routes/customers';
import { reportRoutes } from './routes/reports';
import { auditRoutes } from './routes/audit';
import { settingsRoutes } from './routes/settings';
import { partnerRoutes } from './routes/partners';

export const app = new Hono<AppContextEnv>();

// Security headers on all responses
app.use('*', async (c, next) => {
  await next();
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('X-Frame-Options', 'DENY');
  c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
  c.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  c.header('Cache-Control', 'no-store');
  if (c.env.ENVIRONMENT === 'production' || c.req.url.startsWith('https://')) {
    c.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
});

// Strict origin CORS
app.use('/api/*', async (c, next) => {
  const allowed = getAllowedOrigins(c.env.ALLOWED_ORIGIN);
  const corsMiddleware = cors({
    origin: (origin) => {
      if (!origin) return allowed[0];
      return allowed.includes(origin) ? origin : '';
    },
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'X-CSRF-Token', 'X-Setup-Secret'],
    credentials: true,
    maxAge: 86400,
  });
  return corsMiddleware(c, next);
});

app.get('/api/health', (c) => {
  return c.json({ ok: true, service: 'bizops-worker' });
});

app.route('/api/auth', authRoutes);
app.route('/api/dashboard', dashboardRoutes);
app.route('/api/products', productRoutes);
app.route('/api/sales', saleRoutes);
app.route('/api/purchases', purchaseRoutes);
app.route('/api/expenses', expenseRoutes);
app.route('/api/suppliers', supplierRoutes);
app.route('/api/customers', customerRoutes);
app.route('/api/reports', reportRoutes);
app.route('/api/audit-logs', auditRoutes);
app.route('/api/settings', settingsRoutes);
app.route('/api/partners', partnerRoutes);

app.notFound((c) => {
  return c.json({ error: 'Endpoint not found', code: 'NOT_FOUND' }, 404);
});

app.onError((err, c) => {
  console.error('[Worker Error]', err.message);
  return c.json(
    {
      error: 'An unexpected internal error occurred. No changes were saved.',
      code: 'INTERNAL_ERROR',
    },
    500,
  );
});

export default app;
