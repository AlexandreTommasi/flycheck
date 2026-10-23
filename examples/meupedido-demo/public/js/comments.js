// Shows the latest customer comments under a product
async function loadComments(productId) {
  const response = await fetch(`/api/products/${productId}/comments`);
  const comments = await response.json();

  const list = document.getElementById("comment-list");
  list.innerHTML = "";

  comments.forEach((comment) => {
    const item = document.createElement("li");
    item.innerHTML = `<strong>${comment.author}</strong>: ${comment.text}`;
    list.appendChild(item);
  });

  showCommentCount(comments.length);
}

// Updates the label with the number of comments
function showCommentCount(count) {
  const label = document.getElementById("comment-count");
  label.textContent = `${count} comments`;
}
