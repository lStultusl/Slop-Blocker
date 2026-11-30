
# What Is The Purpose of This Project?

I really enjoy using Pinterest as a way to gather reference images and fuel my passion for design, however I, like many other artists, find the degree to which AI has polluted any kind
of meaningful art to be sickening. As a result, I decided to make this extension, which aggressively blocks AI generated material and ads on Pinterest exclusively.

# How Does It Work?

The first layer of protection involves simply preventing any artworks that are tagged by Pinterest's own AI detection system from appearing on your board. This may be turned off since Pinterest's own detection may not be completely accurate and creates false positives. There is a second layer of detection with the extension's own AI, which will detect images as they are loaded and blur them so the user only has to look at them unless they are clicked upon. 

# How Do I Set It Up?

You can download the whole extension folder here on github (though there is a planned release on the extension store). 

To add the AI detection model, you may go here: https://huggingface.co/TensorFold/detectra-v1/tree/main and download the model.onnx file then put it in a "models" folder. 

In another folder called "vendor" put these files from this link: https://cdn.jsdelivr.net/npm/onnxruntime-web/dist/ : 
- ort.min.js\
- all files starting with "ort-wasm-simd-threaded"\

After putting all of this together, with the model and vendor folder inside the extension folder, you can go to the extensions page of your browser and open it with the "load unpacked" button (or download it on the extension store assuming I do upload it there).

# Notice:
This extension will break eventually since Pinterest will eventually update its internal names or tagging systems, and I don't have any plans at the moment to upkeep this project long-term, though I may revisit it.