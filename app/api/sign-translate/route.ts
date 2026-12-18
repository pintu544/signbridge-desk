import { proxy } from '@/lib/proxy';
export const POST = (request: Request) => proxy('sign/translations', request);
