FROM nginx:1.28-alpine
COPY services/gowa-tls/start.sh /usr/local/bin/start-tls
RUN chmod 755 /usr/local/bin/start-tls
EXPOSE 3443
ENTRYPOINT ["/usr/local/bin/start-tls"]
