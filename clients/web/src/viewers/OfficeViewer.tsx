import { lazy, Suspense, useEffect, useState } from 'react';
import type { ViewerProps } from '../kernel/viewers';
import DownloadCard from './DownloadCard';
import { ViewerMessage } from './common';
import { fetchRendition, renditionOf, type RenditionAnswer } from './office/rendition';

const PdfViewer = lazy(() => import('./PdfViewer'));

const NONE = 'Preview is not available for Office files here. Download it to open it in Office.';

/**
 * Office files are read-only here. A stored file is shown as the PDF the server's optional converter makes of it, in the PDF viewer; where there is no
 * converter (or no PDF can be made) the person gets a download card that says so.
 */
export default function OfficeViewer(props: ViewerProps) {
  const from = props.renditionUrl ?? renditionOf(props.url);
  const [state, setState] = useState<{ from: string; answer: RenditionAnswer | { state: 'preparing' } } | null>(null);

  useEffect(() => {
    if (!from) return;
    const stop = new AbortController();
    const say = (answer: RenditionAnswer | { state: 'preparing' }) => {
      if (!stop.signal.aborted) setState({ from, answer });
    };
    fetchRendition(from, stop.signal, () => say({ state: 'preparing' })).then(say, () =>
      say({ state: 'refused', why: 'The preview could not be loaded. Download the file to open it.' }),
    );
    return () => stop.abort();
  }, [from]);

  if (!from) return <DownloadCard {...props} note={NONE} />;
  const answer = state?.from === from ? state.answer : null;
  if (answer?.state === 'ready') {
    return (
      <Suspense fallback={<ViewerMessage title="Loading preview" />}>
        <PdfViewer {...props} mime="application/pdf" url={from} data={answer.pdf} downloadUrl={props.url} />
      </Suspense>
    );
  }
  if (answer?.state === 'none') return <DownloadCard {...props} note={NONE} />;
  if (answer?.state === 'refused') return <DownloadCard {...props} note={answer.why} />;
  return answer ? <ViewerMessage title="Preparing the preview…">The first time can take up to a minute.</ViewerMessage> : <ViewerMessage title="Loading preview" />;
}
