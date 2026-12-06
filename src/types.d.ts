// Build artifacts imported as text.
declare module "*.txt" {
  const content: string;
  export default content;
}
