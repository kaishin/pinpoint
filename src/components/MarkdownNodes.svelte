<script lang="ts">
  import type {RenderNode} from "../lib/markdown";
  import MarkdownNodes from "./MarkdownNodes.svelte";

  let {nodes}: {nodes: RenderNode[]} = $props();
</script>

{#each nodes as node}{#if "text" in node}<span data-start={node.start}>{node.text}</span
    >{:else if node.children.length === 0 && /^(br|hr|input)$/.test(node.tag)}<svelte:element
      this={node.tag}
      {...node.attrs}
    />{:else}<svelte:element this={node.tag} {...node.attrs}
      ><MarkdownNodes nodes={node.children} /></svelte:element
    >{/if}{/each}
