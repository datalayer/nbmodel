import { ICollaborativeDrive } from '@jupyter/docprovider';
import { JupyterFrontEnd, JupyterFrontEndPlugin, ILayoutRestorer } from '@jupyterlab/application';
import { WidgetTracker, IWidgetTracker } from '@jupyterlab/apputils';
import { Token } from '@lumino/coreutils';
import { ExampleWidgetFactory, ExampleDocModelFactory } from './factory';
import { ExampleDoc } from './model';
import { ExampleDocWidget } from './widget';

/**
 * The name of the factory that creates editor widgets.
 */
const FACTORY = 'Example Editor';

export type IExampleDocTracker = IWidgetTracker<ExampleDocWidget>;

// Export a token so other extensions can require it
export const IExampleDocTracker = new Token<IExampleDocTracker>(
  'exampleDocTracker'
);

/**
 * Initialization data for the documents extension.
 */
const extension: JupyterFrontEndPlugin<IExampleDocTracker> = {
  id: '@datalayer/nbmodel:playground',
  description: 'JupyterLab extension for a collaborative playground.',
  autoStart: true,
  requires: [ILayoutRestorer],
  optional: [ICollaborativeDrive],
  provides: IExampleDocTracker,
  activate: (
    app: JupyterFrontEnd,
    restorer: ILayoutRestorer,
    drive: ICollaborativeDrive | null
  ) => {
    const namespace = 'documents-example';
    const tracker = new WidgetTracker<ExampleDocWidget>({ namespace });
    if (restorer) {
      restorer.restore(tracker, {
        command: 'docmanager:open',
        args: widget => ({ path: widget.context.path, factory: FACTORY }),
        name: widget => widget.context.path
      });
    }
    app.docRegistry.addFileType({
      name: 'example',
      displayName: 'Example',
      mimeTypes: ['text/json', 'application/json'],
      extensions: ['.example'],
      fileFormat: 'text',
      contentType: 'exampledoc' as any
    });
    if (drive) {
      const sharedExampleFactory = () => {
        return ExampleDoc.create();
      };
      drive.sharedModelFactory.registerDocumentFactory(
        'exampledoc',
        sharedExampleFactory
      );
    }
    const modelFactory = new ExampleDocModelFactory();
    app.docRegistry.addModelFactory(modelFactory);
    const widgetFactory = new ExampleWidgetFactory({
      name: FACTORY,
      modelName: 'example-model',
      fileTypes: ['example'],
      defaultFor: ['example']
    });
    widgetFactory.widgetCreated.connect((sender, widget) => {
      widget.context.pathChanged.connect(() => {
        tracker.save(widget);
      });
      tracker.add(widget);
    });
    app.docRegistry.addWidgetFactory(widgetFactory);
    return tracker;
  }
};

export default extension;
