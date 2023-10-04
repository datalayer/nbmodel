import { HardDriveIcon } from '@datalayer/icons-react';
import { PlayRoundIcon } from '@datalayer/icons-react';
import { Box, NavList } from '@primer/react';
import { NbModelProps } from '../NbModel';
import Drives from './content/Drives';
import Playground from './content/Playground';
import useStore from '../state/zustand';

const NbModelTab = (props: NbModelProps) => {
  const { adapter } = props;
  const { tab, setTab } = useStore();
  return (
    <>
      <Box sx={{display: 'flex'}}>
        <Box>
          <NavList sx={{
              '> *': {
                paddingTop: '0px'
              }
            }}>
            <NavList.Item aria-current={tab === 0.0 ? 'page' : undefined} onClick={e => setTab(0.0)}>
              <NavList.LeadingVisual>
                <PlayRoundIcon />
              </NavList.LeadingVisual>
              Playground
            </NavList.Item>
            <NavList.Item aria-current={tab === 0.1 ? 'page' : undefined} onClick={e => setTab(0.1)}>
              <NavList.LeadingVisual>
                <HardDriveIcon colored/>
              </NavList.LeadingVisual>
              Drives
            </NavList.Item>
          </NavList>
        </Box>
        <Box ml={3} sx={{ width: '100%'}}>
          {(tab === 0.0) && <Playground adapter={adapter} />}
          {(tab === 0.1) && <Drives adapter={adapter} />}
        </Box>
      </Box>
    </>
  );
}

export default NbModelTab;
