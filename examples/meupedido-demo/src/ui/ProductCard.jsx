import React from "react";

// Card with the product photo, name and a short rich-text description
export default function ProductCard({ product }) {
  return (
    <div className="product-card">
      <img src={product.imageUrl} alt={product.name} />
      <h3>{product.name}</h3>
      <div dangerouslySetInnerHTML={{ __html: product.description }} />
      <span className="price">R$ {product.price.toFixed(2)}</span>
    </div>
  );
}
