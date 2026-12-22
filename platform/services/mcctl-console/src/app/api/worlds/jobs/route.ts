import { GET as getWorld, DELETE as deleteWorld } from '../[name]/route';
import { NextRequest } from 'next/server';
import { proxyJobs } from './proxy';

export const dynamic = 'force-dynamic';

// This static route also matches a world literally named "jobs".
const params = Promise.resolve({ name: 'jobs' });
export const GET = (request: NextRequest) => getWorld(request, { params });
export const DELETE = (request: NextRequest) => deleteWorld(request, { params });
export const POST = (request: NextRequest) => proxyJobs(request);
