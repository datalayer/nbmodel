import { useState, useEffect } from 'react';
import { ThemeProvider, BaseStyles, Box } from '@primer/react';
import { UnderlineNav } from '@primer/react/drafts';
import { JupyterLabAppAdapter } from '@datalayer/jupyter-react';
import { WheelIcon } from '@datalayer/icons-react';
import { requestAPI } from './jupyterlab/handler';
import useStore from './state/zustand';
import NbModelTab from './tabs/NbModelTab';
import AboutTab from './tabs/AboutTab';

export type NbModelProps = {
  adapter?: JupyterLabAppAdapter;
}

const NbModel = (props: NbModelProps) => {
  const { adapter } = props;
  const { tab, setTab } = useStore();
  const intTab = Math.floor(tab);
  const [version, setVersion] = useState('');
  useEffect(() => {
    requestAPI<any>('config')
    .then(data => {
      setVersion(data.version);
    })
    .catch(reason => {
      console.error(
        `Error while accessing the jupyter server nbmodel extension.\n${reason}`
      );
    });
  });
  return (
    <>
      <ThemeProvider>
        <BaseStyles>
          <Box>
            <Box>
              <UnderlineNav aria-label="nbmodel">
                <UnderlineNav.Item aria-label="nbmodel-nbmodel" aria-current={intTab === 0 ? "page" : undefined} onSelect={e => {e.preventDefault(); setTab(0.0);}}>
                  NbModel
                </UnderlineNav.Item>
                <UnderlineNav.Item aria-label="nbmodel-about" aria-current={intTab === 1 ? "page" : undefined} icon={() => <WheelIcon colored/>} onSelect={e => {e.preventDefault(); setTab(1.0);}}>
                  About
                </UnderlineNav.Item>
              </UnderlineNav>
            </Box>
            <Box m={3}>
              {intTab === 0 && <NbModelTab adapter={adapter} />}
              {intTab === 1 && <AboutTab version={version} />}
            </Box>
          </Box>
        </BaseStyles>
      </ThemeProvider>
    </>
  );
}

export default NbModel;
