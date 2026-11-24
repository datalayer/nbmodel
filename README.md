[![Datalayer](https://images.datalayer.io/legacy/datalayer-25.svg)](https://datalayer.ai)

[![Become a Sponsor](https://img.shields.io/static/v1?label=Become%20a%20Sponsor&message=%E2%9D%A4&logo=GitHub&style=flat&color=1ABC9C)](https://github.com/sponsors/datalayer)

# 🪐 🛞 NbModel

> A collaborative and extensible data model on top of Jupyter NbFormat.

NbModel is a collaborative and extensible data model on top of [Jupyter NbFormat](https://github.com/jupyter/nbformat).

It is used as foundation for [Jupyter RTC](https://github.com/datalayer/jupyter-rtc).

```bash
yarn
npm run build
# open http://localhost:3063
# open http://localhost:8888/api/jupyter/lab?token=60c1661cc408f978c309d04157af55c9588ff9557c9380e4fb50785750703da6
npm start
```

```bash
pip install -e .[test]
jupyter labextension develop . --overwrite
jupyter labextension list
jupyter server extension list
# open http://localhost:8888/api/jupyter/lab?token=60c1661cc408f978c309d04157af55c9588ff9557c9380e4fb50785750703da6
npm jupyterlab
```
