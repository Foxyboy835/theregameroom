// Lets tests import files that use 'cloudflare:workers'.
import { register } from 'node:module';
register('./hooks.js', import.meta.url);
