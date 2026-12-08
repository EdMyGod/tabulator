export default {
	"avg":function(values, data, calcParams){
		var output = 0,
		precision = typeof calcParams.precision !== "undefined" ? calcParams.precision : 2;

		if(values.length){
			output = values.reduce(function(sum, value){
				return Number(sum) + Number(value);
			});

			output = output / values.length;

			output = precision !== false ? output.toFixed(precision) : output;
		}

		return parseFloat(output).toString();
	},
	"max":function(values, data, calcParams){
		var output = null,
		precision = typeof calcParams.precision !== "undefined" ? calcParams.precision : false;

		values.forEach(function(value){

			value = Number(value);

			if(value > output || output === null){
				output = value;
			}
		});

		return output !== null ? (precision !== false ? output.toFixed(precision) : output) : "";
	},
	"min":function(values, data, calcParams){
		var output = null,
		precision = typeof calcParams.precision !== "undefined" ? calcParams.precision : false;

		values.forEach(function(value){

			value = Number(value);

			if(value < output || output === null){
				output = value;
			}
		});

		return output !== null ? (precision !== false ? output.toFixed(precision) : output) : "";
	},
	"sum":function(values, data, calcParams){
		var output = 0,
		precision = typeof calcParams.precision !== "undefined" ? calcParams.precision : false;

		if(values.length){
			values.forEach(function(value){
				value = Number(value);

				output += !isNaN(value) ? Number(value) : 0;
			});
		}

		return precision !== false ? output.toFixed(precision) : output;
	},
	"concat":function(values, data, calcParams){
		var output = 0;

		if(values.length){
			output = values.reduce(function(sum, value){
				return String(sum) + String(value);
			});
		}

		return output;
	},
	"count":function(values, data, calcParams){
		var output = 0;

		if(values.length){
			values.forEach(function(value){
				if(value !== null && typeof value !== "undefined" && value !== ""){
					output ++;
				}
			});
		}

		return output;
	},
	"unique":function(values, data, calcParams){
		var unique = values.filter((value, index) => {
			return (values || value === 0) && values.indexOf(value) === index;
		});

		return unique.length;
	},
	"selectedSum":function(values, data, calcParams){
	    var selectedData = calcParams.table.getSelectedData();
	
	    if(selectedData.length){
	        var dataSet = new Set(data);
	
	        selectedData = selectedData.filter(function(row){
	            return dataSet.has(row);
	        });
	
	        if(selectedData.length){
	            values = selectedData.map(function(row){
	                return row[calcParams.field];
	            });
	        }else{
	            values = [];
	        }
	    }
	
	    var output = 0;
	
	    values.forEach(function(value){
	        value = Number(value);
	
	        if(!isNaN(value)){
	            output += value;
	        }
	    });
	
	    return output ? output : "";
	},
	"selectedRatio":function(values, data, calcParams){
	    var selectedData = calcParams.table.getSelectedData();
	    var rows = data;
	
	    if(selectedData.length){
	        var dataSet = new Set(data);
	
	        rows = selectedData.filter(function(row){
	            return dataSet.has(row);
	        });
	    }
	
	    var numerator = 0;
	    var denominator = 0;
	
	    rows.forEach(function(row){
	        var numeratorValue = Number(row[calcParams.numeratorField]);
	        var denominatorValue = Number(row[calcParams.denominatorField]);
	
	        if(Number.isFinite(numeratorValue)){
	            numerator += numeratorValue;
	        }
	
	        if(Number.isFinite(denominatorValue)){
	            denominator += denominatorValue;
	        }
	    });
	
	    if(!rows.length || denominator === 0){
	        return "";
	    }
	
	    return (numerator / denominator) * 100;
	},
};
