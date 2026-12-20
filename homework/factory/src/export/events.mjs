import { refresh } from './publish.mjs';

process.on('factory:changed', refresh);
