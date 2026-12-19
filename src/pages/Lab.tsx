export default function Lab() {
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Training Lab</h1>
          <p>Active-learning workflow for improving the detection model with site-specific images. Available in phase 4.</p>
        </div>
        <span className="badge-soon">Coming in phase 4</span>
      </div>
      <div className="lab">
        <section className="panel">
          <h2>Active-learning cycle</h2>
          <p className="panel__hint">Each cycle adapts the model to your sites and conditions.</p>
          <ol className="loop">
            <li><div><b>Collect hard samples</b><p>Upload images the model handles poorly: low light, distant or occluded workers. Violations added to the training set appear here.</p></div></li>
            <li><div><b>Annotate with pre-labels</b><p>The current model proposes bounding boxes; an administrator corrects, adds or removes them.</p></div></li>
            <li><div><b>Export the dataset</b><p>Images and annotations are exported in COCO format for training.</p></div></li>
            <li><div><b>Fine-tune on GPU</b><p>A Google Colab notebook applies data augmentation (flip, brightness, blur, rotation) and fine-tunes RF-DETR.</p></div></li>
            <li><div><b>Evaluate and promote</b><p>Both models are scored (mAP) on the same validation set. The new model is deployed only if it outperforms the current one.</p></div></li>
          </ol>
        </section>
        <section className="panel">
          <h2>Current model</h2>
          <p className="panel__hint">The model currently serving Live monitoring.</p>
          <table>
            <tbody>
              <tr><th scope="row">Model</th><td>Person detector (COCO-SSD)</td></tr>
              <tr><th scope="row">PPE detection</th><td>Not yet. Arrives with the trained RF-DETR model in phase 3.</td></tr>
              <tr><th scope="row">Training images</th><td className="num">0</td></tr>
            </tbody>
          </table>
        </section>
      </div>
    </>
  );
}
