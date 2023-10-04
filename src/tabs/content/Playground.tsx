import { useState, useEffect } from 'react';
import { Box } from '@primer/react';
import { BoxPanel } from '@lumino/widgets';
import { Lumino } from '@datalayer/jupyter-react';
import { ExampleDocWidget } from './../../jupyterlab/doc/widget';
import { NbModelProps } from '../../NbModel';

const height = "1000px";

const Playground = (props: NbModelProps) => {
  const { adapter } = props;
  const [boxPanel, setBoxPanel] = useState<BoxPanel>();
  useEffect(() => {
    if (adapter) {
      const createPanel = async () => {
        const jupyterlab = adapter.jupyterlab;
        await jupyterlab.commands.execute('apputils:reset');
        const doc = await jupyterlab.commands.execute('docmanager:open', { 
          path: "RTC:test.example",
        }) as ExampleDocWidget;
        /*
        Object.defineProperty((adapter.shell as any), 'currentWidget', {
          get: function() { return doc },
          set: function(widget: Widget | null) {},
        });
        */
        const boxPanel = new BoxPanel();
        boxPanel.spacing = 0;
        boxPanel.addWidget(doc);
        setBoxPanel(boxPanel);
      }
      createPanel().catch(console.error);
    }
  }, [adapter]);
  return (
    <>
      { boxPanel &&
        <Box
          sx={{
              height,
              minHeight: height,
              maxHeight: height,
              width: '100%',
          }}
        >
          <Lumino>{boxPanel}</Lumino>
        </Box >
      }
    </>
  )
}

export default Playground;
