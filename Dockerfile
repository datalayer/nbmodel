# Copyright (c) Datalayer, Inc. https://datalayer.io
# Distributed under the terms of the MIT License.

FROM python:3.11

RUN mkdir /opt/nbmodel

WORKDIR /opt/nbmodel

RUN pip install kazoo

COPY nbmodel /opt/nbmodel
RUN pip install -e ./nbmodel

# COPY frontplane/dist.html /opt/nbmodel/index.html

WORKDIR /opt/nbmodel/editor

EXPOSE 9300

CMD ["python", "-m", "nbmodel"]
