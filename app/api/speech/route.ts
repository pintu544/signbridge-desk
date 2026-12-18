import { proxy } from '@/lib/proxy';
export const POST = (request: Request) => proxy('audio/speech', request);
