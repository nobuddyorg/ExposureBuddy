// @vitest-environment jsdom
import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  installCanvasStubs,
  rgbaImage,
  type CanvasStubs,
} from './canvas.test-support';
import type { RgbaImage } from '../../vision/types';
import { useCanvasImage } from './useCanvasImage';

let stubs: CanvasStubs;

beforeEach(() => {
  stubs = installCanvasStubs();
});

afterEach(() => {
  stubs.restore();
});

function Canvas({
  image,
  size,
}: {
  image: RgbaImage | null;
  size?: { width: number; height: number };
}) {
  const ref = useCanvasImage(image, size);
  return <canvas ref={ref} data-testid="canvas" />;
}

describe('useCanvasImage', () => {
  it('draws the image at its own size', () => {
    const image = rgbaImage(5, 2);
    const { getByTestId } = render(<Canvas image={image} />);
    const canvas = getByTestId('canvas') as HTMLCanvasElement;
    expect(canvas.width).toBe(5);
    expect(canvas.height).toBe(2);
    const [drawn, x, y] = stubs.context.putImageData.mock.calls[0] as [
      ImageData,
      number,
      number,
    ];
    expect([drawn.width, drawn.height, x, y]).toEqual([5, 2, 0, 0]);
    expect(drawn.data).toBe(image.data);
  });

  it('draws nothing for null and again once an image arrives', () => {
    const { rerender } = render(<Canvas image={null} />);
    expect(stubs.context.putImageData).not.toHaveBeenCalled();
    rerender(<Canvas image={rgbaImage(2, 2)} />);
    expect(stubs.context.putImageData).toHaveBeenCalledOnce();
  });

  it('redraws only when the image changes', () => {
    const image = rgbaImage(2, 2);
    const { rerender } = render(<Canvas image={image} />);
    rerender(<Canvas image={image} />);
    expect(stubs.context.putImageData).toHaveBeenCalledOnce();
    rerender(<Canvas image={rgbaImage(2, 2, 9)} />);
    expect(stubs.context.putImageData).toHaveBeenCalledTimes(2);
  });

  it('leaves the canvas alone when the browser gives no 2D context', () => {
    stubs.restore();
    stubs = installCanvasStubs();
    (
      HTMLCanvasElement.prototype.getContext as unknown as {
        mockImplementation: (f: () => null) => void;
      }
    ).mockImplementation(() => null);
    const { getByTestId } = render(<Canvas image={rgbaImage(3, 3)} />);
    expect((getByTestId('canvas') as HTMLCanvasElement).width).not.toBe(3);
    expect(stubs.context.putImageData).not.toHaveBeenCalled();
  });

  it('keeps the size it is given and stretches a smaller image over it, through a canvas of the image size', () => {
    const preview = rgbaImage(3, 2, 7);
    const { getByTestId } = render(
      <Canvas image={preview} size={{ width: 12, height: 8 }} />,
    );
    const canvas = getByTestId('canvas') as HTMLCanvasElement;
    expect([canvas.width, canvas.height]).toEqual([12, 8]);
    const [drawn] = stubs.context.putImageData.mock.calls[0] as [ImageData];
    expect(drawn.data).toBe(preview.data);
    const [source, x, y, width, height] = stubs.context.drawImage.mock
      .calls[0] as [HTMLCanvasElement, number, number, number, number];
    expect([source.width, source.height]).toEqual([3, 2]);
    expect([x, y, width, height]).toEqual([0, 0, 12, 8]);
  });

  it('puts an image of the size it is given as it is', () => {
    render(<Canvas image={rgbaImage(4, 2)} size={{ width: 4, height: 2 }} />);
    expect(stubs.context.putImageData).toHaveBeenCalledOnce();
    expect(stubs.context.drawImage).not.toHaveBeenCalled();
  });

  it('stretches an image that matches the size in one edge only', () => {
    render(<Canvas image={rgbaImage(4, 1)} size={{ width: 4, height: 2 }} />);
    expect(stubs.context.drawImage).toHaveBeenCalledOnce();
  });

  it('draws nothing stretched when the browser gives the image no canvas of its own', () => {
    (
      HTMLCanvasElement.prototype.getContext as unknown as {
        mockImplementationOnce: (f: () => unknown) => {
          mockImplementationOnce: (f: () => null) => void;
        };
      }
    )
      .mockImplementationOnce(() => stubs.context)
      .mockImplementationOnce(() => null);
    render(<Canvas image={rgbaImage(2, 2)} size={{ width: 4, height: 4 }} />);
    expect(stubs.context.putImageData).not.toHaveBeenCalled();
    expect(stubs.context.drawImage).not.toHaveBeenCalled();
  });
});
