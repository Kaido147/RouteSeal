import { Still, Composition, registerRoot } from 'remotion';
import '@fontsource-variable/inter/index.css';
import '@fontsource/ibm-plex-mono/latin-500.css';
import './style.css';
import { Showcase } from './Showcase';
import { Thumbnail } from './Thumbnail';

registerRoot(() => (
  <>
    <Composition
      id="RouteSealShowcase"
      component={Showcase}
      width={1920}
      height={1080}
      fps={30}
      durationInFrames={1620}
    />
    <Still id="RouteSealThumbnail" component={Thumbnail} width={1280} height={720} />
  </>
));
