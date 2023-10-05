import { useState, useEffect } from 'react';
import { LuminoBox } from '@datalayer/jupyter-react';
import { ExampleDocWidget } from './../../jupyterlab/doc/widget';
import { NbModelProps } from '../../NbModel';

const Playground = (props: NbModelProps) => {
  const { adapter } = props;
  const [doc, setDoc] = useState<ExampleDocWidget>();
  useEffect(() => {
    if (adapter) {
      const createPanel = async () => {
        const jupyterlab = adapter.jupyterlab;
        await jupyterlab.commands.execute('apputils:reset');
        const doc = await jupyterlab.commands.execute('docmanager:open', { 
          path: "RTC:test.example",
        }) as ExampleDocWidget;
        setDoc(doc);
      }
      createPanel().catch(console.error);
    }
  }, [adapter]);
  return (
    <>
      { doc && <LuminoBox>{doc}</LuminoBox> }
    </>
  )
}

export default Playground;
