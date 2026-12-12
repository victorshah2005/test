/* Web Worker entry: answers {id, type, params} with {id, type, result}. */
import { handle } from "./jobs.js";

self.onmessage = (e) => self.postMessage(handle(e.data));
