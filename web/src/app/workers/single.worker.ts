import { decodeAt, decodeFitting } from '../exposure/decode';
import { createInstanceSegmenter } from '../exposure/ml/instanceSegmenter';
import { openOnnxModel } from '../exposure/ml/onnxModel';
import { allowOnlyOwnOrigin } from '../exposure/ml/ownOriginOnly';
import { workerScope } from '../exposure/workerScope';
import { serveRequests } from '../exposure/workerServe';
import { createSingleService } from '../vision/pipeline/singleService';

// Its own script keeps the ML runtime out of the burst workers; first of all, nothing here may reach another origin.
allowOnlyOwnOrigin(self);

const scope = workerScope();

serveRequests(
  scope,
  createSingleService(
    {
      decode: decodeFitting,
      decodeAt,
      ...createInstanceSegmenter(openOnnxModel, self),
    },
    (message) => scope.postMessage(message),
  ),
);
