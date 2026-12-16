import { generateParallax } from "../../tools/pack/parallax-gen";

self.onmessage = async (event: MessageEvent<File>) => {
    try {
        const image = generateParallax(await event.data.text());
        const bitmap = await createImageBitmap(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height));
        self.postMessage(bitmap, { transfer: [bitmap] });
    } catch (error) { self.postMessage((error as Error).message); }
};
