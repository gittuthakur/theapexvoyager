import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { SafeImage } from '@/components/ui/SafeImage';

afterEach(() => vi.unstubAllEnvs());

describe('SafeImage local Google photo mode', () => {
  it.each([
    ['/api/places/photo/by-place?placeId=ChIJspiti&i=0&w=1200', 'Spiti Valley homestay', 'destination-spiti.jpg'],
    ['/api/places/photo?name=places%2FManali%2Fphotos%2Fold&w=640', 'Manali hotel', 'destination-manali.jpg'],
    ['/api/places/photo/by-place?placeId=ChIJunknown&i=0&w=640', 'Unknown mountain stay', 'Villas-and-Cottages.jpg']
  ])('replaces %s with the relevant local curated image', (src, alt, expectedImage) => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('NEXT_PUBLIC_GOOGLE_PHOTOS_MODE', '');
    const html = renderToStaticMarkup(<SafeImage src={src} alt={alt} width={640} height={384} />);
    expect(html).toContain(expectedImage);
    expect(html).not.toContain('/api/places/photo');
  });
});
