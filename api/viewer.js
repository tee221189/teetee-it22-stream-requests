import { cloudApi } from '../cloud/queue.js';

export default { fetch: request => cloudApi(request) };
