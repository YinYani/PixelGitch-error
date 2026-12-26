import { lazy, Suspense, useEffect, useState } from 'react';
import { useLang } from '../i18n';
import { useEditor } from '../store/editor';
import { useUi } from '../store/ui';
import { BackgroundStudio } from './BackgroundStudio';
import { FractalStudio } from './FractalStudio';
import { GifStudio } from './GifStudio';
import { TopBar } from './TopBar';
import { LeftPanel } from './LeftPanel';
import { RightPanel } from './RightPanel';
import { Preview } from './Preview';

// Loaded when opened: the other tabs do not pay for it.
const MediaStudio = lazy(() => import('./media/MediaStudio'));
const VideoStudio = lazy(() => import('./video/VideoStudio'));

function screenSize() {
  return window.innerWidth < 600 ? 'mobile' : window.innerWidth < 1024 ? 'tablet' : 'desktop';
}

export function App() {
  const lang = useLang((s) => s.lang);
  const mode = useUi((s) => s.mode);
  const backgroundTab = useUi((s) => s.backgroundTab);
  const [screen, setScreen] = useState(screenSize);
  const [leftOpen, setLeftOpen] = useState(false);
  const [rightOpen, setRightOpen] = useState(false);
  const [overlayVisible, setOverlayVisible] = useState(false);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closePanels();
      // Video Studio has a history of its own.
      if (!(e.ctrlKey || e.metaKey) || useUi.getState().mode === 'video') return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) {
        e.preventDefault();
        useEditor.getState().undo();
      } else if ((k === 'z' && e.shiftKey) || k === 'y') {
        e.preventDefault();
        useEditor.getState().redo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    const handleResize = () => setScreen(screenSize());
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Each screen size has its own drawers, so the drawer state is dropped when it changes.
  useEffect(() => closePanels(), [screen]);

  const openLeft = () => {
    setLeftOpen(true);
    setOverlayVisible(true);
  };
  const openRight = () => {
    setRightOpen(true);
    setOverlayVisible(true);
  };
  const closePanels = () => {
    setLeftOpen(false);
    setRightOpen(false);
    setOverlayVisible(false);
  };

  const showLeftPanel = screen !== 'desktop';
  const showRightPanel = screen !== 'desktop';

  return (
    <div className={`app${mode === 'editor' ? '' : ` is-${mode}`}`}>
      <TopBar onOpenLeft={openLeft} onOpenRight={openRight} showLeft={screen === 'mobile'} showRight={showRightPanel} />
      {mode === 'backgrounds' ? (
        backgroundTab === 'fractals' ? (
          <FractalStudio />
        ) : (
          <BackgroundStudio />
        )
      ) : mode === 'gif' ? (
        <GifStudio />
      ) : mode === 'media' ? (
        <Suspense fallback={null}>
          <MediaStudio />
        </Suspense>
      ) : mode === 'video' ? (
        <Suspense fallback={null}>
          <VideoStudio />
        </Suspense>
      ) : (
        <>
          {showLeftPanel && <LeftPanel className={leftOpen ? 'is-open' : ''} onClose={closePanels} />}
          {showRightPanel && <RightPanel className={rightOpen ? 'is-open' : ''} />}
          {!showLeftPanel && <LeftPanel />}
          {!showRightPanel && <RightPanel />}
          <Preview />
          {(showLeftPanel || showRightPanel) && (
            <div className={`panel-overlay${overlayVisible ? ' is-visible' : ''}`} onClick={closePanels} aria-hidden="true" />
          )}
        </>
      )}
    </div>
  );
}
