import { useState } from 'react';
import { SunIcon } from '@datalayer/icons-react';
import { Box, NavList } from '@primer/react';
import { JupyterFrontEndProps } from '../NbModel';
import Content from './content/Content';

const MainTab = (props: JupyterFrontEndProps) => {
  const { jupyterFrontEnd: app } = props;
  const [nav, setNav] = useState(1);
  return (
    <>
      <Box sx={{display: 'flex'}}>
        <Box>
          <NavList sx={{
              '> *': {
                paddingTop: '0px'
              }
            }}>
            <NavList.Item aria-current={nav === 1 ? 'page' : undefined} onClick={e => setNav(1)}>
              <NavList.LeadingVisual>
                <SunIcon />
              </NavList.LeadingVisual>
              NbModel
            </NavList.Item>
          </NavList>
        </Box>
        <Box ml={3} sx={{ width: '100%'}}>
          {(nav === 1) && <Content jupyterFrontEnd={app} />}
        </Box>
      </Box>
    </>
  );
}

export default MainTab;
