import { cn } from '@/lib/utils';
import { GoogleMapsAttribution } from '@/components/ui/GoogleMapsAttribution';
import { PhotoCreditGate } from '@/components/ui/PhotoCreditGate';
import type { DestinationPhotoCredit as Credit } from '@/types/destination';

/**
 * Visible Google photo credit: the author name(s) (linked to their Google Maps profile when Google gave one), a link to the
 * photo on Google Maps, and, when Google supplied one, a link to report a problem with it. It is never rendered inside another
 * link (a destination card's own link wraps the image, so the card places this beside that link, not inside it). Renders
 * nothing without a complete credit, and never fills one in.
 *
 * Google Maps attribution (https://developers.google.com/maps/documentation/places/web-service/policies): "in the form of the Google Maps
 * logo whenever possible"; the text "Google Maps" only where space is limited, at 12 to 16sp, never wrapped onto two lines.
 *  - `logo` (the roomy destination hero): the official, unmodified logo (the outlined variant, the pill sits over a photo) inside the same
 *    container, under the credit line, with its required clear space and the accessible name "Google Maps".
 *  - default (a small card or tile): the space-limited text form: the "Google Maps" link at 12px, on one line.
 */
export function DestinationPhotoCredit({ credit, className, logo = false }: { credit?: Credit; className?: string; logo?: boolean }) {
  if (!credit || credit.authors.length === 0 || !credit.googleMapsUri) return null;

  const creditLine = (
    <p className="break-words">
      Photo by{' '}
      {credit.authors.map((author, index) => (
        <span key={`${author.displayName}-${index}`}>
          {index > 0 ? ', ' : ''}
          {author.uri ? (
            <a href={author.uri} target="_blank" rel="noopener noreferrer" className="underline">
              {author.displayName}
            </a>
          ) : (
            author.displayName
          )}
        </span>
      ))}
      {' · '}
      {/* Google: "Prevent browsers from translating Google Maps by using the HTML attribute translate=\"no\"". In the longer label only the name is protected. */}
      {logo ? (
        <a href={credit.googleMapsUri} target="_blank" rel="noopener noreferrer" className="whitespace-nowrap underline">
          View photo on <span translate="no">Google Maps</span>
        </a>
      ) : (
        <a href={credit.googleMapsUri} target="_blank" rel="noopener noreferrer" translate="no" className="whitespace-nowrap underline">
          Google Maps
        </a>
      )}
      {credit.flagContentUri ? (
        <>
          {' · '}
          <a href={credit.flagContentUri} target="_blank" rel="noopener noreferrer" className="whitespace-nowrap underline">
            Report
          </a>
        </>
      ) : null}
    </p>
  );

  return (
    <PhotoCreditGate>
      <div className={cn('max-w-full rounded-xl bg-black/60 px-2.5 py-1 text-xs leading-4 text-white backdrop-blur-sm', className)}>
        {creditLine}
        {logo ? <GoogleMapsAttribution variant="card" background="busy-dark" className="-mx-2.5 -mb-1" /> : null}
      </div>
    </PhotoCreditGate>
  );
}
