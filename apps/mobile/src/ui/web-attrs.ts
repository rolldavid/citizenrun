export type NoSnippetProps = { dataSet: { nosnippet: '' } };

/** The props that mark a view as data-nosnippet on the web; phones ignore dataSet. */
export function noSnippet(): NoSnippetProps {
  return { dataSet: { nosnippet: '' } };
}
