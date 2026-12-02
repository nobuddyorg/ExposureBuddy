import { openInpaintModel } from '../exposure/ml/onnxModel';
import { allowOnlyOwnOrigin } from '../exposure/ml/ownOriginOnly';
import { workerScope } from '../exposure/workerScope';
import { serveRequests } from '../exposure/workerServe';
import { createFillService } from '../vision/pipeline/fillService';

// Started only for the learned fill, and it fetches the model: first of all, nothing here may reach another origin.
allowOnlyOwnOrigin(self);

const scope = workerScope();

serveRequests(
  scope,
  createFillService(openInpaintModel, (message) => scope.postMessage(message)),
);
