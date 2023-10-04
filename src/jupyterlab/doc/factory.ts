import { ABCWidgetFactory, DocumentRegistry } from '@jupyterlab/docregistry';
import { Contents } from '@jupyterlab/services';
import { ExampleDocWidget, ExamplePanel } from './widget';
import { ExampleDoc, ExampleDocModel } from './model';

export class ExampleWidgetFactory extends ABCWidgetFactory<ExampleDocWidget, ExampleDocModel> {

  constructor(options: DocumentRegistry.IWidgetFactoryOptions) {
    super(options);
  }

  protected createNewWidget(context: DocumentRegistry.IContext<ExampleDocModel>): ExampleDocWidget {
    return new ExampleDocWidget({
      context,
      content: new ExamplePanel(context)
    });
  }
}

export class ExampleDocModelFactory implements DocumentRegistry.IModelFactory<ExampleDocModel> {

  get name(): string {
    return 'example-model';
  }

  get contentType(): Contents.ContentType {
    return 'exampledoc' as any;
  }

  get fileFormat(): Contents.FileFormat {
    return 'text';
  }

  readonly collaborative: boolean = true;

  get isDisposed(): boolean {
    return this._disposed;
  }

  dispose(): void {
    this._disposed = true;
  }

  preferredLanguage(path: string): string {
    return '';
  }

  createNew(options: DocumentRegistry.IModelOptions<ExampleDoc>): ExampleDocModel {
    return new ExampleDocModel(options);
  }

  private _disposed = false;
}
