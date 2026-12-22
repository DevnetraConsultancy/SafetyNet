# Training data: sources, licences and credits

Checked on 22-12-2026. Only sources whose stated licence allows commercial use are in the training notebook.

| Dataset | Credit | Licence stated by the publisher |
|---|---|---|
| [Construction-PPE](https://docs.ultralytics.com/datasets/detect/construction-ppe) | Ultralytics team, November 2026 | CC BY 4.0 (LICENSE.txt in the archive) |
| [Helmet Detection Dataset for Industrial Warehouses](https://doi.org/10.17632/3gsccdgbjw.1) | A. Álvarez Sánchez, S. García González, D. Cruz García, G. Villarrubia González, 2026; extends Hard Hat Workers (Northeastern University, China) | CC BY 4.0 |
| [Hard Hat Workers](https://www.kaggle.com/datasets/andrewmvd/hard-hat-detection), only if the one above cannot be downloaded | Northeastern University, China | CC0 (to be confirmed on the page) |
| [Safety Helmet and Reflective Jacket](https://www.kaggle.com/datasets/niravnaik/safety-helmet-and-reflective-jacket) | Nirav B. Naik | Apache 2.0 (as listed by Dataset Ninja; to be confirmed on the page) |
| [Construction Site Safety](https://www.kaggle.com/datasets/snehilsanyal/construction-site-safety-image-dataset-roboflow) | Roboflow Universe Projects | CC BY 4.0 (to be confirmed on the page) |
| [COCO 2017](https://cocodataset.org) | COCO Consortium; photos by Flickr users | Labels CC BY 4.0. Photos: only those marked CC BY, CC BY-SA, no known copyright restrictions or US Government work |
| [Open Images V7](https://storage.googleapis.com/openimages/web/index.html) | Google LLC; photos by Flickr users | Labels CC BY 4.0. Photos listed as CC BY 2.0 |
| RF-DETR code and starting weights (Nano to Large) | Roboflow | Apache 2.0 |

Not used: **SH17** (research and education only). Models trained before 22-12-2026 used it, so the notebook keeps its weights in a
separate Drive folder (`SafetyNet/commercial`) and never starts from the older ones.

A publisher's licence covers what the publisher could license. Some of these sets were collected from the web, and none of them
says that the people in the photos agreed to it. Have a lawyer look at this list before selling the model.
