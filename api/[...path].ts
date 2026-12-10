import { createApiApp } from '../src/server/apiApp.ts';
import { errorHandlerMiddleware } from '../src/server/middleware/errorHandler.ts';

const app = createApiApp();
app.use(errorHandlerMiddleware);

export const config = { maxDuration: 300 };

export default app;
