# Intermediate CA certificates

Some government servers send only their own certificate and leave out the intermediate
certificate that links it to a root. Browsers fill the gap by downloading the intermediate named
in the certificate's Authority Information Access field; Node does not, and refuses the
connection with `UNABLE_TO_VERIFY_LEAF_SIGNATURE`.

The fetcher offers the public intermediates in this folder to the TLS client alongside Node's
default root certificates (`trust.ts`). They only help it build the chain. Certificate
verification stays on, and a chain is still accepted only when it ends at a root in Node's own
store: an intermediate here is never a trust anchor, and a file here that is self-signed or not a
CA certificate stops the fetcher from starting.

Each file is the issuer's own published certificate, converted from DER to PEM and otherwise
unchanged. The files are PEM text named `.crt`, because the repository ignores `*.pem` as
signing material. `trust.test.ts` checks that every file is listed here with its SHA-256 fingerprint
and is issued by a root in Node's bundled store.

| File                                                 | Subject                                                                    | Issuer                                                                    | SHA-256 fingerprint                                                                               | Valid until | Source (AIA caIssuers)                                                  | Needed by        |
| ---------------------------------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ----------- | ----------------------------------------------------------------------- | ---------------- |
| `digicert-global-g3-tls-ecc-sha384-2020-ca1.crt`     | CN=DigiCert Global G3 TLS ECC SHA384 2020 CA1, O=DigiCert Inc, C=US        | CN=DigiCert Global Root G3, OU=www.digicert.com, O=DigiCert Inc, C=US     | `05:87:D6:BD:28:19:58:7A:B9:0F:B5:96:48:0A:57:93:BD:9F:75:06:A3:EA:CE:73:F5:EA:B3:66:01:7F:E2:59` | 2031-04-13  | `http://cacerts.digicert.com/DigiCertGlobalG3TLSECCSHA3842020CA1-2.crt` | www.house.mi.gov |
| `go-daddy-secure-ca-g2.crt`                          | CN=Go Daddy Secure Certificate Authority - G2, O=GoDaddy.com, Inc., C=US   | CN=Go Daddy Root Certificate Authority - G2, O=GoDaddy.com, Inc., C=US    | `97:3A:41:27:6F:FD:01:E0:27:A2:AA:D4:9E:34:C3:78:46:D3:E9:76:FF:6A:62:0B:67:12:E3:38:32:04:1A:A6` | 2031-05-03  | `https://certs.godaddy.com/repository/gdig2.crt`                        | www.cga.ct.gov   |
| `sectigo-public-server-authentication-ca-ov-r40.crt` | CN=Sectigo Public Server Authentication CA OV R40, O=Sectigo Limited, C=GB | CN=Sectigo Public Server Authentication Root R46, O=Sectigo Limited, C=GB | `8E:B2:F1:7D:66:89:41:C3:9A:7F:CA:0C:EE:12:7A:E0:EB:AF:44:46:10:63:1C:CA:3C:D1:9E:AB:46:C5:82:4A` | 2040-05-13  | `http://crt.sectigo.com/SectigoPublicServerAuthenticationCAOVR40.crt`   | www.ilga.gov     |

To add one: read the AIA caIssuers URL from the failing host's certificate, download the
intermediate from that URL, convert it with `openssl x509 -inform DER -in <file> -out <name>.crt`,
check that its issuer is a root in Node's store, and add a row here.
