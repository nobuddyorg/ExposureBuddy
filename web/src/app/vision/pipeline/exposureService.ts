import type { AlignService } from './alignService';
import type { Served, WorkerRequest, WorkerResponse } from './protocol';
import { unexpectedRequest } from './unexpectedRequest';
import type { StackService } from './stackService';

export type ExposureService = (
  request: WorkerRequest,
) => Promise<Served<WorkerResponse>>;

/**
 * One handler for every request a worker can get, whichever role the coordinator gave it.
 * Every worker runs the same script, so a browser that starts two workers from one URL cannot mix their roles up.
 */
export function createExposureService(
  align: AlignService,
  stack: StackService,
): ExposureService {
  return (request) => {
    switch (request.type) {
      case 'decode-reference':
      case 'set-reference':
      case 'align':
      case 'learned-reference':
      case 'align-learned':
      case 'warp-rows':
        return align(request);
      case 'add-reference':
      case 'add-frame':
      case 'drop-frame':
      case 'add-mask':
      case 'set-trail':
      case 'crop':
      case 'stack-rows':
      case 'add-rows':
      case 'render':
      case 'render-reference':
      case 'take-unseen':
      case 'adopt-fill':
        return stack(request);
      default:
        // `satisfies never`: a request type added to the protocol but not routed here fails to compile.
        return Promise.reject(
          unexpectedRequest('worker', request satisfies never),
        );
    }
  };
}
