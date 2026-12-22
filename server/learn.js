import { parentPort, workerData } from 'node:worker_threads';
import { train } from './services/latent.js';
parentPort.postMessage(train(workerData));
